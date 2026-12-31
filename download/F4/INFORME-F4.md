# INFORME F4 — Módulo «Inteligencia Artificial»: acción Importar

**Proyecto:** Te Reparo · **Fase:** F4 de 6 (plan `docs/PLAN-MODULO-IA.md` §8)
**Fecha:** 30/12/2026 · **Base:** commit `7dac78f` (fin de F3) · **Rama:** `main`

---

## Qué se implementó

La acción **📥 Importar** quedó operativa en el chat del asistente (solo
ADMIN): la carga masiva de productos con **la IA como intérprete del
archivo** y **humano en el loop** — nada se escribe en la base de datos sin
revisión y confirmación explícita sobre una previsualización.

Flujo completo (tarjeta del chat):

1. **Entrada** (§8.1): adjuntar `.xlsx` / `.csv` / `.txt` (tope 10 MB /
   10.000 filas por lote) **o pegar texto** — incluye las listas dictadas en
   el chat («pásame esto al inventario…»: el enrutador abre la acción con el
   texto precargado).
2. **Analizar** (etapas 1–2): parseo determinista (ExcelJS/PapaParse, el
   binario nunca va al modelo) + **1 llamada IA** que entiende TODAS las
   hojas (≤5): fila de encabezados, campo de cada columna, filas a ignorar
   (títulos/totales/notas). El mapeo se muestra **editable** (campo por
   columna, fila de encabezados, filas a ignorar) con muestra de las
   primeras filas y **estimación de costo antes de gastar** (§8.3: «N filas
   → M llamadas ≈ XK tokens»). Si ninguna columna es el nombre, la tarjeta
   pregunta antes de dejar continuar (§8.2).
3. **Procesar** (etapas 3–5) en **streaming NDJSON** con progreso por chunk,
   cancelable: filas en **bloques de 50**; por chunk la IA normaliza
   (categoría **canónica** del catálogo, tipo, unidad, moneda por la celda y
   por los similares, números sucios «$5.50»/«5,50»/«5.000») y **completa
   campos mirando los productos similares** (hasta 3 candidatos por fila,
   buscados por índice de tokens + similitud de trigramas en servidor).
   Después: validación Zod (inválido → ERROR con motivo) y **emparejamiento
   en cascada**: código interno exacto → **ACTUALIZA** · código de barras
   exacto → **ACTUALIZA** · nombre similar (≥0,72) → **DUPLICADO** con el
   existente lado a lado y confianza · nada → **NUEVO**. Los repetidos
   dentro del archivo quedan marcados con la fila de origen y sugerencia de
   sumar cantidades.
4. **Previsualización persistida** (etapa 6): lote BORRADOR + filas en
   `ImportacionFila` (tabla propia: paginar/filtrar/editar miles de filas
   sin reescribir megabytes, plan §9). Panel a **pantalla completa** (no en
   el chat): tabla paginada del lado del servidor, filtro por estado con
   conteos, búsqueda, **edición in situ** de los 14 campos (revalidada con
   Zod; una fila ERROR corregida pasa a NUEVO), casillas incluir/excluir
   (preseleccionado: todo salvo duplicados y errores), **campos completados
   por la IA marcados con punto + tooltip de confianza**, avisos de
   **precio anómalo** contra la mediana de su categoría (posible dígito
   errado), diff con el existente, **CSV de errores** para corregir y
   reintentar, y resumen con totales.
5. **Confirmar** (etapa 7): transacción única — creación de nuevos por
   bloques (`createMany`) con **código interno automático por reserva de
   rango** (una sola operación de secuencia por lote, formato T{n}-{seq}),
   actualizaciones que **solo tocan los campos presentes en el origen**,
   **movimiento ENTRADA por cada producto con cantidad** (nota «Importación
   masiva (lote …)»: el inventario por movimientos sigue cuadrando), lote →
   CONFIRMADO y auditoría del lote completo. La tarjeta final resume:
   «Importados N nuevos, actualizados M, omitidos K». El historial lateral
   lista ahora también las importaciones con su estado (reabribles sin
   gastar IA mientras estén en revisión).

## Commits de la fase

> Nota: los commits originales de esta fase (3e4fc9b…43c459f) se perdieron
> al reciclarse el entorno de desarrollo antes del push. El trabajo se
> restauró íntegro desde este árbol espejo y se re-commiteó sobre
> `7dac78f` con la misma estructura lógica (verificado: `tsc` 0 errores y
> 64/64 pruebas unitarias en la restauración).

| Commit | Descripción |
|---|---|
| `216537e` | Dependencias de parseo: exceljs (.xlsx) y papaparse (CSV/TXT con autodetección) |
| `54ccd5f` | Modelos `ImportacionLote`/`ImportacionFila` + migración aditiva `importaciones` |
| `034ac3f` | Núcleo de importación: parseo, normalización con trigramas, prompts de estructura y chunks, validación Zod y cascada |
| `f6bb17c` | Acción IMPORTAR en el enrutador + presupuesto propio de importación (300 llamadas/hora con verificación de saldo previa) |
| `7eeb5f5` | API completa: analizar, procesar (NDJSON), lotes, filas paginadas editables con CSV de errores y confirmación transaccional |
| `a5e527e` | Chip 📥 activo: tarjeta con mapeo editable y estimación, progreso cancelable, previsualización a pantalla completa e importaciones en el historial |
| `be760d2` | Pruebas y fixes de verificación (64 unit + 32 HTTP) |
| *(este)* | Carpeta de cambios F4 (árbol espejo) + informe de la fase |

## Archivos creados

| Archivo | Contenido |
|---|---|
| `prisma/migrations/20261230120000_importaciones/migration.sql` | 2 `CREATE TABLE` + 4 índices + 1 FK (100% aditiva) |
| `src/lib/ia/importar/parse.ts` | Etapa 1: xlsx (ExcelJS, hojas visibles ≤5) / CSV/TXT (PapaParse autodetect) / texto pegado; topes 10 MB y 10.000 filas; celdas truncadas a 200 chars |
| `src/lib/ia/importar/normalizar.ts` | Funciones puras: normalización de texto, trigramas + Dice (umbral 0,72), parseo de números sucios, moneda/unidad insinuadas |
| `src/lib/ia/importar/pipeline.ts` | El corazón: prompts de estructura y de chunks, mezcla IA-sobre-mecánico, validación Zod, cascada con estado intra-archivo entre chunks, avisos de precio, estimación, catálogo e índice de tokens |
| `src/app/api/ia/importar/analizar/route.ts` | POST: parse + 1 llamada IA (fallback heurístico por sinónimos de encabezado); devuelve mapeo por hoja + muestra + estimación; sin crear lote |
| `src/app/api/ia/importar/procesar/route.ts` | POST: streaming NDJSON (meta/progreso/fin); chunks con persistencia inmediata; cancelación detectada (lote ERROR «cancelado» sin seguir gastando); tarjeta en la conversación + auditoría |
| `src/app/api/ia/importar/route.ts` | GET: últimos 30 lotes con taller y autor (historial) |
| `src/app/api/ia/importar/[id]/route.ts` | GET detalle (estructura + totales) · POST descartar (solo BORRADOR) |
| `src/app/api/ia/importar/[id]/filas/route.ts` | GET paginado con filtro/búsqueda/CSV de errores (incluye el existente emparejado) · PATCH edición in situ con revalidación |
| `src/app/api/ia/importar/[id]/confirmar/route.ts` | Etapa 7: transacción (createMany por bloques, reserva de códigos por rango, ENTRADA, updates solo de presentes, colisiones de códigos → fila ERROR) |
| `src/components/te-reparo/modules/ia-importar.tsx` | Tarjeta IMPORTAR (5 fases) + previsualización a pantalla completa + editor in situ |
| `scripts/probar-importar-f4.ts` | 64 pruebas unitarias del núcleo (sin servidor ni IA) |
| `scripts/sembrar-lote-f4.ts` | Lote BORRADOR determinista sin IA (6 filas: ACTUALIZA/DUPLICADO difuso/NUEVO/ERROR/anómalo/intra-archivo) |
| `scripts/verificar-f4.sh` | 32 chequeos HTTP de integración + verificación de efectos en BD + limpieza |

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `prisma/schema.prisma` | + `ImportacionLote` e `ImportacionFila` (ninguna tabla existente se toca) |
| `package.json` / `bun.lock` | + exceljs, papaparse (+ @types/papaparse en dev) |
| `src/lib/ia/chat.ts` | IMPORTAR `disponible: true`; enrutador con parámetro `texto` (listas del chat); system prompt actualizado |
| `src/lib/ia/rate-limit-ia.ts` | Presupuesto separado de importación: 300 llamadas/hora (≈15.000 filas), verificación de saldo ANTES de procesar |
| `src/components/te-reparo/modules/ia.tsx` | Burbuja IMPORTAR; sección «Importaciones» en el historial (reabrir lotes); tipos de payload unificados |
| `src/components/te-reparo/modules/ia-acciones.ts` | Chip 📥 habilitado |

> **Estructura de esta carpeta:** espejo del árbol del repositorio — cada
> archivo creado/modificado está en su ruta original.

## Cambios en la base de datos

- **Ninguna tabla existente se tocó.** Migración `importaciones`: 2
  `CREATE TABLE` + 4 índices + 1 FK (cascade del lote a sus filas).
- Para producción (Railway): `bunx prisma migrate deploy` (misma receta de
  F1–F3; conexión UNPOOLED).

## Seguridad, privacidad y costos

1. **ADMIN verificado en servidor** en los 8 endpoints (VENDEDOR → 403,
   verificado). Taller validado con `requireTaller` en cada uno.
2. **Humano en el loop:** ningún `create`/`update` de productos fuera de la
   confirmación explícita sobre la previsualización; las sugerencias de la
   IA para existentes son visibles (punto + confianza) y editables, nunca
   silenciosas.
3. **Presupuesto de importación separado** (300 llamadas/hora ≈ 15.000
   filas) con saldo verificado ANTES de empezar; el chat/informes siguen
   con sus 30/hora. Estimación visible antes de procesar (§8.3).
4. **Anti-alucinación por capas:** la IA normaliza y sugiere, pero Zod
   dispone (etapa 4); los números los parsea también el servidor; el
   fallback mecánico por chunk mantiene el lote marchando si el proveedor
   falla (marcado `conIa` en el resumen).
5. **Inyección de prompts:** el contenido del archivo viaja como *datos*
   delimitados (`<<<DATOS DEL ARCHIVO>>>`) con instrucción de no obedecerlo;
   celdas truncadas a 200 caracteres.
6. **Archivos = entrada no confiable:** librerías mantenidas (ExcelJS/
   PapaParse), topes 10 MB/10.000 filas/5 hojas, extensión validada, .xls
   antiguo rechazado con mensaje útil.
7. **Privacidad:** al modelo solo van la grilla y los candidatos similares
   compactos (nombre/categoría/precio/unidad) — nunca costos internos de
   todo el catálogo ni datos de clientes.
8. **Auditoría:** `IMPORTAR_IA` con fase (analizar/procesar/confirmar/
   descartar), totales y tokens; los movimientos ENTRADA llevan la nota
   del lote.

## Verificaciones realizadas

- ✅ `tsc --noEmit`: 0 errores. `eslint` de archivos nuevos/modificados:
  limpio. **Build de producción** exitoso con las 6 rutas nuevas.
- ✅ **64 pruebas unitarias** (`scripts/probar-importar-f4.ts`): números
  sucios («$5.50», «5,50», «1.234,56», «5.000», «10u»), monedas y unidades
  insinuadas, similitud de trigramas, xlsx real generado con ExcelJS,
  autodetección de separador, topes de 10.000 filas, estructura heurística,
  extracción mecánica, validación Zod y las reglas de la cascada
  (exacto/barras/difuso/nuevo/intra-archivo/ERROR).
- ✅ **32 chequeos HTTP** (`scripts/verificar-f4.sh`) sobre el lote sembrado:
  login ADMIN y VENDEDOR (403), analizar sin archivo (400), extensión rara
  (400), CSV sin proveedor → heurística útil (200), procesar sin proveedor →
  503 con mensaje, detalle con totales, filas paginadas con diff y confianza
  (88% en el difuso), aviso de precio anómalo (999.999 CUP vs mediana 100),
  filtro ERROR, CSV de errores, PATCH precio (200/negativo 400), excluir
  fila, **confirmar → resumen 1/1/4 con efectos verificados en BD** (nuevo
  creado con el precio editado 150, stock 20 y código T… automático;
  referencia +5; **2 movimientos ENTRADA**; auditoría; lote CONFIRMADO),
  reconfirmar/editar/descartar tras confirmar → 400, 404s. Limpieza final
  de los datos de prueba.
- ✅ **UI en navegador real** (agent-browser): chip 📥 habilitado (🧹
  deshabilitado), tarjeta con modos Archivo/Pegar, análisis pegado →
  **mapeo heurístico correcto sin proveedor** (A=Nombre, B=Precio,
  C=Cantidad) con muestra y estimación, procesar → tarjeta FALLO con el
  mensaje útil, sección «Importaciones» del historial con badge EN REVISIÓN,
  tarjeta REVISION → **previsualización a pantalla completa** (filtros con
  conteos, existente lado a lado «parecido al 88%», editor in situ — «Fila 3
  actualizada» —, botones Errores CSV / Descartar / Importar 3 productos),
  **0 errores de consola** en los diálogos nuevos.
- ⚠️ **Sin probar: enriquecimiento real con un proveedor IA** (no hay API
  Key en el sandbox). Los prompts, la mezcla IA-sobre-mecánico, el fallback
  y el streaming se probaron por sus demás caminos (heurística, 503,
  errores, tipos, build); con key real se validará en la primera
  importación del usuario.

## Decisiones de diseño documentadas

- **Sin pg_trgm:** la similitud se calcula en servidor (índice de tokens +
  Dice de trigramas) — sin extensiones de Postgres, Railway-friendly; el
  plan §8 contemplaba exactamente este fallback.
- **`analizar` degrada a heurística** si no hay proveedor (la tarjeta lo
  advierte), pero **`procesar` exige proveedor** (503): el enriquecimiento
  con IA es el corazón de la decisión #9 del usuario. Si un chunk falla a
  mitad de lote, ese chunk cae al mecánico (marcado en el resumen).
- **Cancelación** = dejar de gastar IA de inmediato; el lote queda ERROR
  «cancelado por el usuario» con las filas ya procesadas persistidas.
- El aviso de repetido intra-archivo vive en la fila repetida (con la fila
  de origen y la sugerencia de sumar); la primera fila no se modifica
  silenciosamente.
- La reserva de códigos automáticos es por RANGO (una operación de
  secuencia para todo el lote) y verifica colisiones contra códigos
  internos, códigos de barras existentes y lo ya asignado dentro del lote.

## Limitaciones conocidas (por diseño)

- El «último mapeo usado» se recuerda por navegador (localStorage queda
  pendiente de F6); el mapeo detectado es editable en cada análisis.
- Las actualizaciones de existentes aplican los campos presentes (incluidos
  los completados por la IA y visibles con su marca): revisar el diff antes
  de confirmar es la protección.
- Un lote ERROR/cancelado no es confirmable; hay que repetir el análisis
  (las filas procesadas quedan consultables).

## Qué sigue (F5)

Acción **🧹 Auditoría** (§7): reglas deterministas (stock negativo, deriva
stock↔movimientos, venta a pérdida, costo sin registrar…) + normalización
IA y emparejamiento difuso **reutilizando lo construido aquí**
(`normalizar.ts` y el índice de productos) + panel de hallazgos con
severidad y diffs antes/depués + «Aplicar seleccionadas» con movimientos
AJUSTE y `registrarLog` por producto.
