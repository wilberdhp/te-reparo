# INFORME F6 — Módulo «Inteligencia Artificial»: Pregunta libre + endurecimiento

**Proyecto:** Te Reparo · **Fase:** F6 de 6 (plan `docs/PLAN-MODULO-IA.md` §6 Fase 2 y §11)
**Fecha:** 31/12/2026 · **Base:** commit `e573de1` (fin de F5) · **Rama:** `main`

---

## Qué se implementó

La **última fase del plan**: «Pregúntale a tus datos» — el dueño escribe una
pregunta puntual en el chat («¿qué producto se vendió más la semana pasada?»,
«cuánto entró hoy por Zelle»), la IA genera **una** consulta SQL, un
**validador obligatorio** la revisa, se ejecuta con un **rol de Postgres de
solo lectura** y la respuesta se redacta en streaming con las cifras exactas.
Junto a ella, el **endurecimiento** del plan §11: contadores de consumo por
funcionalidad, purga de conversaciones y PDF de informes (este último ya
cubierto desde F3 con Imprimir/PDF, ahora también para las respuestas
libres). Con F6 cierra el módulo IA completo del plan v2.

**El circuito completo de una pregunta:**

1. **Enrutador** (1 llamada barata): distingue pregunta puntual → acción
   `PREGUNTA` (copia la pregunta como parámetro) de informe de plantilla →
   `REPORTE`. Criterio explícito en el prompt: «informe/reporte» o tema de
   plantilla → REPORTE; pregunta concreta que pide un dato o ranking corto →
   PREGUNTA.
2. **Tarjeta en el chat** (sin gasto): la pregunta editable + interruptor
   «incluir todos los talleres» (decisión #1 del plan: taller activo por
   defecto) + botón «Consultar a los datos».
3. **Generación del SQL** (1 llamada): el modelo recibe el **catálogo
   mínimo** — 19 vistas del esquema `ia` con sus columnas y los valores
   posibles (tipos de movimiento, métodos de pago, monedas…) — más el
   alcance. Regla dura: solo `ia."Tabla"` con comillas dobles.
4. **Validador (la aduana, sin excepciones):** una sola sentencia; solo
   `SELECT`/`WITH`; sin comentarios (`--`, `/*`), dollar-quoting ni
   backticks; ~40 palabras prohibidas por límite de palabra (escrituras,
   DDL, transacciones, `pg_sleep`, `pg_read_file`, dblink…); **solo
   identificadores del catálogo** (toda tabla/columna entre comillas debe
   existir en las vistas `ia`); esquemas `public`/`pg_catalog`/
   `information_schema` vetados; **LIMIT garantizado** (100 inyectado, 5000
   recortado a 200); **tallerId forzado** como literal cuando el alcance es
   un taller y el SQL toca una tabla con esa columna; máximo 2.000
   caracteres. **Fail-closed**: ante la duda, rechaza.
5. **Reintentos con feedback** (hasta 3 intentos): el motivo del rechazo del
   validador —y los errores del propio Postgres— vuelven al modelo como
   corrección («su SQL fue rechazado por X, corrija solo eso»). Si no lo
   logra, tarjeta FALLO con el motivo y **nada se ejecutó**.
6. **Ejecución**: conexión del rol `te_reparo_ia` con
   `statement_timeout = 8s` (vía `DATABASE_URL_LECTURA` o trust local;
   fallback registrado a la conexión principal protegida solo por el
   validador). Máximo 200 filas, celdas truncadas.
7. **Redacción** (1 llamada): la respuesta se escribe **en streaming** en la
   tarjeta, con respuesta directa primero y las cifras EXACTAS de los
   resultados — el modelo recibe la tabla (hasta 50 filas) y no puede
   inventar números.
8. **Persistencia**: tarjeta `PREGUNTA` en la conversación (pregunta, SQL,
   columnas, 15 filas, duración, vía) + **informe LIBRE** en `AiInforme`
   (nuevo `tipo`/`pregunta`, aparece en el historial con ❓, exportable a
   Markdown y PDF) + `registrarLog PREGUNTA_IA` con SQL, vía y tokens.

**Transparencia:** el SQL ejecutado siempre es visible en la tarjeta
(detalle plegable), junto a la vía de ejecución («rol de solo lectura» o
«validador, sin rol dedicado»), el número de filas y los milisegundos.

## El rol de solo lectura: lo peor que puede pasar es leer de más

`scripts/rol-lectura.ts` (idempotente, `bun run db:rol-lectura`) crea:

- **Esquema `ia`** con 19 vistas — una por tabla de negocio, con **columnas
  explícitas**: `Usuario` **sin** `passwordHash`; nada de `AiConfig` (la API
  Key cifrada), `AuditLog`, `AiConversacion/AiMensaje/AiInforme`,
  `ImportacionLote/Fila` ni `PlantillaTicket`. Una columna nueva sensible en
  `public` jamás filtra por descuido: la vista hay que editarla a propósito.
- **Rol `te_reparo_ia`** con `USAGE` en `ia` y `SELECT` solo sobre esas
  vistas; `REVOKE` explícito de todo en `public`. Verificado en vivo: lee
  `ia."Producto"`, recibe *permission denied* en `public."Usuario"` y en
  cualquier `DELETE`.

Producción: correr el script una vez con el dueño de las tablas y exportar
`DATABASE_URL_LECTURA` (documentado en `.env.example` y abajo). Sin ella,
la pregunta funciona igual pero la tarjeta y la auditoría hacen constar la
vía `FALLBACK_VALIDADOR`.

## Endurecimiento (plan §11)

1. **Contadores — `/api/ia/consumo` + card «Consumo del período»:** últimos
   30 días, tokens y llamadas **por funcionalidad** (chat / reportes /
   preguntas libres / importaciones / auditoría) con notas honestas (las
   preguntas son ~2 llamadas; los tokens por chunk de importación no se
   registran; las reglas de auditoría son gratis), totales y **límites por
   hora vigentes** (30 general, 300 importación) calculados de lo ya
   persistido — nunca de estimaciones.
2. **Purga de conversaciones — `/api/ia/conversaciones/purga` + card
   «Mantenimiento»:** vista previa del conteo por selección (7/30/60/90
   días), borrado transaccional de TODAS las conversaciones sin actividad
   reciente (mensajes en cascada; **los informes guardados no se tocan**),
   confirmación con AlertDialog y `registrarLog PURGA_CONVERSACIONES_IA`.
3. **Límites por usuario:** ya existían (30/h general + 300/h importación,
   F2/F4); ahora son visibles en la card de consumo y las preguntas libres
   pagan su costo real en el presupuesto general.
4. **PDF de informes:** Imprimir/PDF (diálogo de impresión del navegador,
   mecánica `.solo-impresion` de los tickets) ya existía para informes de
   plantilla; F6 lo extiende a las respuestas de preguntas libres y las
   conserva en el historial re-abrible.

## Commits de la fase

| Commit | Descripción |
|---|---|
| `56b12bd` | Núcleo de pregunta libre: catálogo de 19 vistas ia, prompts texto→SQL, validador estricto y ejecutor con rol de solo lectura |
| `d440e09` | API /api/ia/preguntar: reintentos con feedback, ejecución con rol lectura y timeout, redacción streaming e informe LIBRE (migración tipo/pregunta) |
| `1c18a76` | Acción PREGUNTA en el enrutador (preguntas puntuales ≠ informes de plantilla) + fallback por palabras clave sin proveedor |
| `a688cd6` | Chip ❓ activo: tarjeta de pregunta (SQL visible, tabla de resultados, respuesta streaming, exporte MD/PDF), markdown compartido e informes LIBRE en el historial |
| `4191abc` | Endurecimiento: /api/ia/consumo y purga de conversaciones en dos cards nuevas de Configuración → IA |
| `b5ea885` | Pruebas y fixes de verificación (58 unit + 35 HTTP + UI en navegador) — scripts F3/F5 robustos |
| *(este)* | Carpeta de cambios F6 (árbol espejo) + informe de la fase |

## Archivos creados

| Archivo | Contenido |
|---|---|
| `src/lib/ia/pregunta.ts` | Núcleo puro: catálogo de las 19 vistas (columnas y `tieneTaller`), `promptSqlSystem/User` (reglas duras + alcance), `extraerSql` (fences), `validarSql` (la aduana completa), `ejecutarConsulta` (rol lectura con cache de disponibilidad + fallback transaccional Prisma con `SET LOCAL statement_timeout`), `tablaMarkdown`, `promptRedaccion`, `tituloDePregunta` |
| `src/app/api/ia/preguntar/route.ts` | POST streaming NDJSON: validación de entrada → alcance (`requireTaller`) → proveedor → 3 intentos de generación con feedback → ejecución → redacción streaming → persistencia (tarjeta + informe LIBRE) y `registrarLog` (OK y DENEGADO) |
| `src/app/api/ia/consumo/route.ts` | GET: tokens/llamadas por funcionalidad de lo persistido + totales + límites vigentes |
| `src/app/api/ia/conversaciones/purga/route.ts` | GET vista previa (conteo) + POST borrado transaccional con cascada y auditoría |
| `src/components/te-reparo/modules/ia-pregunta.tsx` | TarjetaPregunta: formulario (pregunta editable + interruptor de talleres), estado CONSULTANDO con streaming, resultados y SQL en detalles plegables, exporte MD/PDF, restauración desde el historial |
| `src/components/te-reparo/modules/ia-markdown.tsx` | Render de markdown compartido (extraído de ia.tsx para evitar ciclos) |
| `scripts/rol-lectura.ts` | Rol `te_reparo_ia` + esquema `ia` con 19 vistas sin columnas sensibles + grants/revokes, idempotente, con `--verificar` |
| `scripts/probar-pregunta-f6.ts` | 58 pruebas unitarias del núcleo (catálogo, prompts, extracción, validador, tabla, título) |
| `scripts/sembrar-purga-f6.ts` | Conversación vieja determinista para la prueba de purga |
| `scripts/verificar-f6.sh` | 35 chequeos HTTP de integración (permisos, validaciones, 503, consumo, purga, informes LIBRE, enrutador) |
| `prisma/migrations/20261231120000_pregunta_libre/` | `AiInforme.tipo` (PLANTILLA/LIBRE) + `AiInforme.pregunta` — aditiva con default |

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `prisma/schema.prisma` | `AiInforme`: campos `tipo` y `pregunta` |
| `src/lib/ia/chat.ts` | Acción `PREGUNTA` en `ACCIONES_IA` y system prompt (las preguntas puntuales ya se pueden hacer); guía REPORTE-vs-PREGUNTA y ejemplos en el enrutador; `enrutarPorPalabrasClave` abre la tarjeta al pedir preguntar (sin proveedor la consulta fallará con 503 útil) |
| `src/app/api/ia/reportes/route.ts` | Listado con `tipo` y `pregunta` |
| `src/app/api/ia/reportes/[id]/route.ts` | Detalle con `tipo` y `pregunta` |
| `src/components/te-reparo/modules/ia.tsx` | Tarjeta PREGUNTA en el chat; `InformeMarkdown` compartido; informes LIBRE re-abribles desde el historial (badge ❓, pregunta en la burbuja); mensaje de bienvenida actualizado |
| `src/components/te-reparo/modules/ia-acciones.ts` | Chip ❓ Preguntar (descubribilidad de la acción) |
| `src/components/te-reparo/modules/config-ia.tsx` | Cards «Consumo del período» y «Mantenimiento de conversaciones» (vista previa + confirmación) |
| `scripts/verificar-f3.sh` | Fix previo detectado por F6: la disculpa sin proveedor se prueba con mensaje sin palabras clave (desde F5 «dame el informe» abre la tarjeta, que es mejor UX) |
| `scripts/verificar-f5.sh` | Conteo de catálogo dinámico (el 1394 endurecido se rompía al sembrar datos de otras fases) |
| `package.json` | Script `db:rol-lectura` |
| `.env.example` | `DATABASE_URL_LECTURA` documentada |

> **Estructura de esta carpeta:** espejo del árbol del repositorio — cada
> archivo creado/modificado está en su ruta original.

## Cambios en la base de datos

**Uno, aditivo** (migración `20261231120000_pregunta_libre`): `AiInforme`
gana `tipo TEXT NOT NULL DEFAULT 'PLANTILLA'` y `pregunta TEXT` — ninguna
tabla existente se toca, los informes previos quedan como PLANTILLA.
Desplegar con el flujo seguro de siempre (`prisma migrate deploy`).

**Aparte, infraestructura de solo lectura** (fuera de las migraciones
porque es material del rol de clúster, no del esquema):
`bun run db:rol-lectura` crea el esquema `ia` con las 19 vistas, el rol
`te_reparo_ia` y los grants. En producción: correrlo una vez con el dueño
de las tablas, darle password al rol y exportar
`DATABASE_URL_LECTURA=postgresql://te_reparo_ia:…@servidor:5432/te_reparo`.
Sin ese paso la fase funciona igual (fallback protegido por el validador,
haciéndolo constar en tarjeta y auditoría).

## Seguridad, privacidad y costos

1. **ADMIN verificado en servidor** en los 3 endpoints nuevos (VENDEDOR →
   403 verificado). Conversación propia validada; taller con
   `requireTaller`; errores de entrada (400/404) antes que el 503 de
   configuración.
2. **Defensa en profundidad para el SQL:** capa 1, el prompt (solo vistas
   `ia`); capa 2, el validador (fail-closed, ~40 palabras prohibidas,
   catálogo cerrado, LIMIT, tallerId, sin comentarios); capa 3, el rol
   `te_reparo_ia` (ni SELECT en `public`, ni escrituras posibles); capa 4,
   `statement_timeout 8s` y tope de 200 filas. El peor caso de un fallo
   simultáneo de las capas 1-2 es **leer de más** las vistas sin datos
   sensibles, nunca escribir.
3. **tallerId forzado:** cuando el alcance es el taller activo, el literal
   del taller debe aparecer en el SQL si este toca tablas con `tallerId`
   (verificado en pruebas); con «todos los talleres» se libera a propósito.
4. **Privacidad (decisión #8):** al proveedor viajan la pregunta, el
   catálogo de columnas (nombres, no datos) y los resultados de la consulta
   (máx. 200 filas con celdas truncadas). Las vistas excluyen hashes,
   keys y logs; el cliente de la app sigue sin ver la API Key.
5. **Presupuesto:** cada pregunta consume del límite general de 30/h
   (1 por generación de SQL —más reintentos— y 1 por redacción), todo
   visible en la card de consumo; sin proveedor la tarjeta ni siquiera
   gasta (la consulta responde 503 antes de llamar).
6. **Auditoría:** `PREGUNTA_IA` con pregunta, vía, filas, duración y
   tokens (y DENEGADO si no se logró una consulta válida);
   `PURGA_CONVERSACIONES_IA` con el conteo.

## Verificaciones realizadas

- ✅ `tsc --noEmit`: 0 errores. `eslint` de `src/` y `scripts/`: limpio.
  **Build de producción** exitoso con las 3 rutas nuevas. `bun test`: 71/71.
- ✅ **58 pruebas unitarias** (`scripts/probar-pregunta-f6.ts`): catálogo
  (19 vistas, sin columnas sensibles, marcas `tieneTaller`), prompts
  (esquema, taller forzado/liberado, LIMIT, catálogo completo),
  extracción de fences, y el validador: acepta SELECT/CTE con filtro
  de taller, LIMIT inyectado (100) y recortado (5000→200), `OFFSET`, `;`
  final tolerado, `updatedAt`/`OFFSET` sin falsos positivos; **rechaza**
  INSERT/UPDATE/DELETE/DROP/TRUNCATE/GRANT/CREATE/SELECT INTO/pg_sleep/
  pg_read_file/comentarios/`$$`/backticks/dos sentencias/UPDATE inicial/
  EXPLAIN/esquemas public-pg_catalog-information_schema/tabla y columna
  fuera del catálogo/ausencia de tablas ia/taller no forzado/taller ajeno/
  LIMIT MySQL/SQL de +2.000 caracteres/SET/BEGIN/COPY.
- ✅ **35 chequeos HTTP** (`scripts/verificar-f6.sh`): rol de lectura
  verificado en BD, login ADMIN/VENDEDOR (403 en los 3 endpoints),
  validaciones 400/404 (antes del 503), **503 útil sin proveedor**,
  consumo (5 funcionalidades + totales + límites coherentes), purga
  (preview exacto, ejecución con la vieja sembrada, preview a 0, días
  inválidos 400), informe LIBRE en listado y detalle con su pregunta, y
  enrutador (el chip abre la tarjeta sin proveedor; la pregunta suelta
  degrada a la disculpa con puntero a Configuración).
- ✅ **Ejecución real verificada** con SQL validado contra el catálogo
  sembrado: top productos vendidos del taller vía `ROL_LECTURA` en ~15 ms.
- ✅ **UI en navegador real** (agent-browser): chip ❓ visible y funcional,
  tarjeta con pregunta editable + interruptor de talleres + botón
  deshabilitado hasta pregunta válida, **camino sin proveedor → tarjeta
  FALLO con el mensaje de configuración**, cards «Consumo del período»
  (tabla con las 5 funcionalidades y conteos reales) y «Mantenimiento» en
  Configuración → IA. Capturas en `download/F6/capturas/`.
- ✅ **Regresión de fases previas:** F3 17/17 (con el fix de la disculpa),
  F4 32/32, F5 25/25 (con el conteo dinámico).

## Cómo se usa

1. Configuración → IA: proveedor, key y modelo (si no estaba de F1).
2. Chat: «¿qué producto se vendió más la semana pasada?» o el botón
   ❓ **Preguntar** → tarjeta → (opcional: editar la pregunta / activar
   «todos los talleres») → **Consultar a los datos**.
3. La tarjeta muestra la tabla de resultados y el SQL (detalles), y la
   respuesta se escribe en vivo; queda guardada como informe LIBRE
   (historial, Descargar .md, Imprimir/PDF).
4. Configuración → IA → **Consumo del período** para vigilar el gasto;
   **Mantenimiento** para purgar conversaciones antiguas.

## Estado del módulo IA (cierre del plan)

| Fase | Entregable | Estado |
|---|---|---|
| F1 | Proveedor, key cifrada, modelos en vivo, pestaña IA | ✅ |
| F2 | Chat con conversaciones, chips, enrutador | ✅ |
| F3 | Reportes: 5 plantillas, streaming, exporte MD/PDF | ✅ |
| F4 | Importación masiva inteligente completa | ✅ |
| F5 | Auditoría de inventario con correcciones aprobadas | ✅ |
| **F6** | **Pregunta libre texto→SQL + endurecimiento** | ✅ |

Las 6 fases del plan v2 (27/12/2026) están completas y desplegables.
