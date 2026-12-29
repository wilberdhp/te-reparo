# Plan Definitivo — Integración de Inteligencia Artificial en Te Reparo · v2 · 27/12/2026

**Estado:** planificación completa y cerrada, sin código escrito. Esta
versión incorpora todas tus decisiones confirmadas y rediseña la
importación masiva según tu aclaración (Excel sin formato base → la IA
interpreta, compara con la BD y completa datos faltantes con productos
similares; miles de filas por importación). Sustituye al borrador del
mismo día.

---

## 1. Decisiones confirmadas

| # | Tema | Decisión final |
|---|---|---|
| 1 | Alcance de datos | **Taller activo** por defecto; interruptor "incluir todos los talleres" solo en reportes. Configuración del proveedor **global única** (una API Key para todo el negocio) |
| 2 | Selección de modelo | **Lista en vivo** según la API Key (lo que esa key permite usar) + lista curada de respaldo si el endpoint falla; modelo **económico por defecto** con etiquetas de costo |
| 3 | Interfaz | **Chat central** con botones de acción: Reportes / Auditoría / Importar / Historial, más línea de texto libre para preguntas directas |
| 4 | Reportes | Fase 1: **plantillas de informe** (números calculados por el servidor con Prisma; la IA solo redacta el análisis). Fase 2: **pregunta libre** (texto → SQL de solo lectura validado) |
| 5 | Emparejamiento | Cascada: `codigoInterno` exacto → `codigoBarras` exacto → similitud difusa de nombre (**posible duplicado** a revisar) → **nuevo** |
| 6 | API Key | **Cifrada en BD** (AES-256-GCM), configurable desde la UI, nunca vuelve al cliente |
| 7 | Persistencia | Informes y conversaciones **se guardan** (re-visibles, exportables, borrables) |
| 8 | Privacidad | **Confirmado** el envío de datos (agregados y contexto acotado) a OpenAI / Google / Anthropic. Sin modelo auto-hospedado por ahora |
| 9 | Formatos | `.xlsx` + `.csv` + `.txt` (sin `.xls` antiguo) |
| 10 | Volumen | **Miles de filas**: tope 10.000 por lote, procesamiento **por chunks** con progreso visible y costo estimado antes de ejecutar |
| 11 | Rol de la IA en la importación | **Obligatorio**: el archivo no tiene formato base; la IA interpreta la estructura, compara con la BD y **completa campos faltantes** usando productos similares o de la misma categoría |

## 2. Sobre qué construimos (ya existe en el proyecto)

| Qué existe | Dónde | Cómo se reutiliza |
|---|---|---|
| Guardas de rol ADMIN | `shell.tsx` (módulos con `roles`), `http.ts` (`requireAuth`/`requireTaller`), `auth.ts` | La sección IA entra con `roles: ['ADMIN']` + verificación de rol **en cada endpoint** |
| Configuración por pestañas | `configuracion.tsx` | Pestaña nueva "IA" para el proveedor |
| Auditoría | `lib/audit.ts` (`registrarLog`, antes/después) | Toda acción de IA queda auditada sin código extra |
| Rate limiting | `lib/rate-limit.ts` | Patrón reutilizado para limitar uso de IA por usuario |
| Únicas de producto | `@@unique([tallerId, codigoInterno])`, `@@unique([tallerId, codigoBarras])` | Base del emparejamiento exacto |
| Inventario por movimientos | `MovimientoInventario` (ENTRADA/AJUSTE/…) | Las importaciones crean movimientos `ENTRADA`; las correcciones de auditoría, `AJUSTE` — el historial siempre cuadra |
| Códigos automáticos | `lib/codigos.ts` (`codigoInternoSugerido`) | Los productos nuevos importados sin código reciben uno automático |
| Multi-taller | `tallerId` + `requireTaller` en toda la API | La IA respeta el alcance del taller activo (decisión #1) |

**No existe aún** (hay que añadirlo): SDK de IA, parser de Excel/CSV,
cifrado de la key, modelos de datos de IA, streaming. La app es SPA con
módulos en `src/components/te-reparo/modules/` y API routes con patrón
uniforme `route() + requireAuth + requireTaller + registrarLog`; la sección
IA replica exactamente ese patrón.

## 3. Arquitectura

```
UI  — módulo ia.tsx (chat + tarjetas de acción + panel de previsualización)
      pestaña "IA" en configuracion.tsx
        │  fetch / SSE (streaming de redacción)
API — /api/ia/*  ← siempre: requireAuth + rol ADMIN + rate limit + registrarLog
        │
Servicios (src/lib/ia/)
   proveedores.ts  → adaptador unificado (openai | gemini | anthropic):
                     listarModelos (en vivo), probarConexion, completar (stream)
   chat.ts         → conversaciones, enrutador de intención, tarjetas
   informes.ts     → contextos de agregados (Prisma) + plantillas de redacción
   importacion.ts  → pipeline completo (§8)
   auditoria.ts    → reglas deterministas + normalización IA
   cifrado.ts      → AES-256-GCM para la API Key
        │
Prisma — AiConfig, AiConversacion, AiMensaje, AiInforme,
         ImportacionLote, ImportacionFila   (todas NUEVAS, cero cambios en tablas existentes)
```

**Dependencias nuevas:** Vercel AI SDK (`ai` + `@ai-sdk/openai` +
`@ai-sdk/google` + `@ai-sdk/anthropic`) — una sola interfaz para los tres
proveedores, streaming nativo en Next.js, cambio de proveedor sin
reescribir nada. **ExcelJS** (`.xlsx`) y **PapaParse** (CSV/TXT), ambos
mantenidos y seguros para entradas no confiables (se descarta SheetJS del
registro npm: sin publicar allí desde 2022 y con CVEs conocidos).

## 4. La sección "Inteligencia Artificial": un chat con acciones

Nueva entrada en el shell: **"Inteligencia Artificial"**, icono de
cerebro/chispa, `roles: ['ADMIN']`, atajo **Alt + 8** (el siguiente libre:
Panel 1, POS 2, Inventario 3, Ventas 4, Clientes 5, Liquidaciones 6,
Configuración 7).

**Composición de la pantalla:**

- **Columna principal: la conversación.** Historial de mensajes con el
  asistente, con streaming cuando redacta. Cada mensaje puede ser texto o
  una **tarjeta interactiva**:
  - *Tarjeta de informe*: selects de plantilla, período y moneda → botón
    Generar → el informe se redacta en vivo dentro de la tarjeta, con
    botones Regenerar / Guardar / Exportar (Markdown y PDF).
  - *Tarjeta de progreso de importación*: "Analizando 3.200 filas… 40 %
    (chunk 25 de 64)" con botón Cancelar.
  - *Tarjeta de auditoría*: resumen de hallazgos por severidad + botón
    "Abrir panel de correcciones".
  - *Tarjeta de previsualización de importación*: resumen (37 nuevos, 210
    actualizan, 12 posibles duplicados, 4 errores) + botón "Abrir tabla
    completa" — la tabla de miles de filas no vive en el chat: abre un
    panel maximizado (§8.6).
- **Barra inferior de composición:** input de texto libre + botón 📎 para
  adjuntar archivos de importación + **chips de acción** sobre el input:
  `📊 Reportes` · `🧹 Auditoría` · `📥 Importar` · `🕘 Historial`.
- **Panel lateral (Historial):** conversaciones anteriores (retomables),
  informes guardados (con filtro por tipo/taller/fecha), nueva
  conversación, borrar.

**Cómo se usa cada chip:**

- **Reportes** → tarjeta con las plantillas (§6). El interruptor "incluir
  todos los talleres" vive aquí (decisión #1).
- **Auditoría** → dispara el análisis del inventario (§7).
- **Importar** → abre el asistente: adjuntar archivo, pegar texto, o
  escribir/pegar la lista directamente en el chat (§8).
- **Historial** → panel lateral con conversaciones e informes.

**Texto libre (preguntar sin botones):** un **enrutador de intención** (el
mismo modelo, con una llamada barata) lee el mensaje y decide: disparar una
acción con parámetros ("hazme el informe de ventas de diciembre" → ejecuta
la plantilla Ventas con ese período) o responder directamente (ayuda, "¿qué
sabes hacer?", dudas de uso). Las **preguntas sobre datos al detalle**
("¿qué producto se vendió más la semana pasada?") se activan en la Fase 6
con texto→SQL; hasta entonces el asistente sugiere la plantilla más
cercana. Así el chat es útil desde el día uno sin abrir la puerta a SQL
prematuro.

**Reglas del chat:** todo mensaje y tarjeta se persiste
(`AiConversacion`/`AiMensaje`); el alcance es el taller activo; cada
llamada al proveedor pasa por rate limit y suma al contador de tokens; el
asistente nunca ejecuta escrituras sin la confirmación explícita del
ADMIN sobre una previsualización.

## 5. Configuración del proveedor (pestaña "IA" en Configuración)

Solo ADMIN (como toda la Configuración ya lo es). Controles:

1. **Proveedor:** OpenAI / Google Gemini / Anthropic (el adaptador es un
   registro; añadir Mistral, DeepSeek u OpenRouter después es una entrada
   más).
2. **API Key** (campo tipo password). Al guardar: se cifra con AES-256-GCM
   (clave maestra en variable de entorno `AI_ENC_KEY` del servidor) y se
   guarda en `AiConfig`. La UI nunca vuelve a mostrarla: solo un hint
   `••••1234` para saber cuál está puesta. Cambiarla = reemplazar (no hay
   historial de keys).
3. **Modelo:** al detectar una key, la app consulta **en vivo** el
   endpoint de modelos del proveedor (lo que esa key puede usar) y llena
   el select; si el endpoint falla, lista curada de respaldo. Etiquetas
   orientativas de costo: *económico* (gpt-4o-mini / gemini-flash /
   claude-haiku) y *premium* (gpt-4o / gemini-pro / claude-sonnet). **El
   modelo económico es el default**; el premium se puede elegir
   puntualmente al regenerar un informe.
4. **Probar conexión:** llamada mínima (pocos tokens) que muestra
   resultado + latencia y guarda `ultimaPruebaOk/At`.
5. **Aviso de privacidad** fijo: "los datos que consultes se envían al
   proveedor elegido para generar el análisis" (decisión #8 confirmada).
6. **Consumo del período:** tokens y llamadas totales y por funcionalidad
   (reportes / importaciones / auditoría / chat), para vigilar el gasto.

## 6. Reportes e informes

**Fase 1 — plantillas (números exactos, la IA redacta).** El servidor
calcula los agregados con Prisma y el modelo **solo escribe el análisis**:
nunca inventa cifras porque las cifras no las calcula él. Plantillas
iniciales (4–5 en F3, el resto después):

1. Ventas del período: total por moneda (convertido con `TasaCambio`
   vigente), ticket promedio, métodos de pago (`PagoVenta`).
2. Top productos vendidos / más devueltos (`VentaItem`, `DevolucionItem`).
3. Stock muerto: sin movimiento en N días (`MovimientoInventario`).
4. Rentabilidad por categoría (precio − costo, a valor de stock).
5. Garantías y devoluciones por técnico/producto — tasa de fallas
   (`Garantia`, `Devolucion`).
6. Liquidaciones del período (`LiquidacionOperario`/`Linea`/`Pago`).
7. Clientes recurrentes y compra promedio (`Cliente`, `Venta`).
8. Transferencias entre talleres y quiebres de stock (`Transferencia`).

Cada informe: resumen ejecutivo, hallazgos, anomalías y recomendaciones,
en español, redactado con streaming. Se guarda en `AiInforme` y se exporta
a Markdown/PDF. El interruptor "incluir todos los talleres" agrega la
comparativa entre talleres.

**Fase 2 — pregunta libre (F6).** "Pregúntale a tus datos": el modelo
recibe el catálogo mínimo de tablas/columnas + la pregunta → genera UNA
sentencia SQL → **validador obligatorio** (solo `SELECT`, una sola
sentencia, palabras prohibidas INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE/
GRANT…, `LIMIT` máximo inyectado, `tallerId` forzado, timeout) → se
ejecuta → los resultados vuelven al modelo para redactar la respuesta.
Idealmente con un **rol de Postgres de solo lectura** exclusivo para esta
vía: el peor caso de un fallo del validador es leer de más, nunca
escribir.

## 7. Auditoría de inventario

**Primero reglas deterministas** (gratis, exactas, sin IA), sobre el
esquema real:

| Regla | Detección |
|---|---|
| Stock negativo | `cantidad < 0` |
| Deriva stock ↔ movimientos | `cantidad` ≠ suma de movimientos |
| Venta a pérdida | `precio < costo` |
| Costo sin registrar | `costo = 0` con `precio > 0` |
| Precio en cero | `precio = 0` en tipo VENTA |
| Stock bajo mínimo | `cantidad < stockMinimo` |
| Código de barras vacío | `codigoBarras` vacío |
| Categorías variantes | misma categoría con mayúsculas/tildes/espacios distintos |
| Posibles duplicados | nombres casi idénticos con códigos distintos |
| Moneda inválida | `monedaPrecio ∉ {CUP, USD, EUR}` |
| Negativos imposibles | `garantiaDias < 0`, `pagoOperarioValor < 0` |
| Servicio con stock | tipo SERVICIO_* con `cantidad > 1` o entradas |

**La IA encima:** propone el catálogo canónico de categorías ("micas
pantalla" / "Micas Pantalla" → `Micas de pantalla`), agrupa duplicados
semánticos con explicación, y sugiere la corrección por hallazgo.
**Nunca escribe directo:** panel de hallazgos con severidad, diff
antes/después, casillas y "Aplicar seleccionadas" → transacción +
`registrarLog` por producto + movimiento `AJUSTE` con nota "Auditoría IA"
cuando toca stock. Reutiliza la normalización y el emparejamiento difuso
construidos para la importación (F4 → F5 por eso).

## 8. Importación masiva inteligente (diseño detallado)

La pieza central; tu aclaración define el enfoque: **el archivo no tiene
formato base**, así que la IA no es un adorno sino el intérprete. El
binario nunca va al modelo: siempre parseamos primero a grilla y la IA
trabaja sobre texto.

### 8.1 Entradas

Adjuntar `.xlsx` / `.csv` / `.txt`, **pegar texto** en un área, o escribir
la lista **en el propio chat** ("pásame esto al inventario: 10 micas de
iPhone 13 a 5 usd…"). Tope: 10 MB / 10.000 filas por lote (más = partir en
lotes, avisando).

### 8.2 Pipeline (7 etapas)

**Etapa 1 — Parseo determinista.** ExcelJS/PapaParse convierten el archivo
en grilla cruda (celdas tal cual). Autodetección de separador en CSV/TXT.

**Etapa 2 — Comprensión de la estructura (IA, 1 llamada).** El modelo ve
la grilla (primeras ~50 filas) y devuelve: qué hoja usar (si hay varias,
**pregunta al usuario cuál**), cuál es la fila de encabezados, qué
significa cada columna (nombre, código, precio, cantidad, categoría…),
unidades embebidas en celdas ("5 unidades"), y filas a ignorar (títulos,
totales, notas). Si la estructura es demasiado ambigua, pregunta en el
chat antes de continuar ("la columna B, ¿es el precio en USD?"). El mapeo
detectado se muestra para confirmación/corrección y se recuerda como
último mapeo usado.

**Etapa 3 — Extracción y enriquecimiento por chunks (IA, el corazón).**
Las filas se procesan en **bloques de 50**. Por cada bloque:
- El servidor recupera de la BD los **productos similares** a cada fila:
  candidatos por similitud de nombre (trigramas de Postgres, extensión
  `pg_trgm`, con fallback a similitud calculada en servidor si no está
  disponible) + productos de la misma categoría.
- El prompt lleva: las 50 filas crudas + los catálogos compactos
  (categorías existentes, unidades usadas) + los candidatos similares por
  fila.
- El modelo devuelve por fila: datos normalizados (categoría **canónica**
  según lo que ya existe en la BD, tipo VENTA/SERVICIO_* inferido, unidad,
  moneda — por el "$"/"usd" de la celda y por magnitud contra similares —,
  números parseados de formatos sucios "$5.50"/"5,50") y **campos
  completados** donde faltaban: si una fila trae "mica iphone 13" sin
  unidad/pagoOperario/garantiaDias, se completan mirando los productos
  similares de la categoría Micas de pantalla. Cada campo inferido queda
  marcado con su origen (IA) y confianza.
- La tarjeta de progreso del chat se actualiza por chunk; se puede cancelar.

**Etapa 4 — Validación determinista post-IA.** Zod valida tipos, rangos y
obligatorios (nombre). Lo inválido → estado **ERROR** con motivo. La IA
propone; el validador dispone.

**Etapa 5 — Emparejamiento con la BD (decisión #5).** Cascada:
`codigoInterno` exacto → **ACTUALIZA** · `codigoBarras` exacto →
**ACTUALIZA** · nombre similar (trigramas) → **POSIBLE DUPLICADO** (se
muestra el existente lado a lado con confianza; decides tú: actualizar,
crear igual o excluir) · nada → **NUEVO** (código interno automático si no
viene). Además: **duplicados intra-archivo** (el mismo producto dos veces
en el Excel se agrupa y sugiere sumar cantidades). Semántica de
actualización: solo se tocan los campos presentes en el origen; los
ausentes mantienen su valor actual; las sugerencias de la IA para
productos existentes son opcionales y visibles, nunca silenciosas.

**Etapa 6 — Lote BORRADOR persistido + tabla de previsualización.** El
lote y sus filas se guardan (`ImportacionLote`/`ImportacionFila`), y se
abre el **panel de previsualización** (pantalla completa, no en el chat):
tabla paginada del lado del servidor con filtro por estado
(NUEVO/ACTUALIZA/DUPLICADO/ERROR), edición in situ de cualquier campo,
casillas incluir/excluir (preseleccionado: todo salvo duplicados y
errores), **campos completados por IA marcados visualmente** (punto de
color + tooltip con confianza), avisos de **precio anómalo** (desviación
grande contra los similares de su categoría: posible dígito errado en el
Excel), y resumen con totales. Descarga CSV de errores para corregir y
reintentar solo lo fallido.

**Etapa 7 — Confirmación.** Botón "Importar N productos" → transacción:
creación de nuevos (`createMany` por bloques), **movimiento `ENTRADA` por
cada producto con cantidad** (nota "Importación masiva #X" — el inventario
por movimientos sigue cuadrando), actualizaciones auditadas de existentes,
lote → CONFIRMADO, y `registrarLog` del lote completo con resumen. La
tarjeta final del chat resume: "Importados 37 nuevos, actualizados 210,
omitidos 16".

### 8.3 Costo por importación (estimación, verificar precios vigentes)

Con el modelo económico, orden de magnitud: una importación de 3.000 filas
≈ 60 chunks ≈ ~130K tokens de entrada + ~120K de salida → **del orden de
centavos a ~0,20 USD** por importación completa. Antes de ejecutar el
análisis, la UI muestra la **estimación de costo** ("3.200 filas → ~64
llamadas → ≈ $0,15 con gpt-4o-mini") y pide confirmación. Los totales
reales se acumulan en el contador de la pestaña IA.

## 9. Modelo de datos (Prisma) — todo aditivo

Ningún modelo existente se toca: cero riesgo para los datos. Se aplica el
flujo de migración seguro ya documentado (`--create-only` → revisar SQL →
`migrate deploy`; los cambios solo crean tablas).

| Modelo | Campos principales | Para qué |
|---|---|---|
| `AiConfig` (1 fila) | `proveedor`, `apiKeyCifrada`, `apiKeyHint`, `modeloPrincipal`, `activo`, `ultimaPruebaOk`, `ultimaPruebaAt`, `updatedAt` | Config global del proveedor |
| `AiConversacion` | `usuarioId`, `tallerId?`, `titulo`, `createdAt/updatedAt` | Historial de chat |
| `AiMensaje` | `conversacionId`, `rol` (USER/ASSISTANT), `contenido`, `tipoCard?`, `payloadJson?` (datos de la tarjeta), `accionJson?` (acción disparada), `tokensIn/out?`, `createdAt` | Mensajes y tarjetas |
| `AiInforme` | `tallerId?`, `usuarioId`, `conversacionId?`, `tipo` (PLANTILLA/LIBRE), `plantillaKey?`, `titulo`, `pregunta`, `contenido` (markdown), `incluirTodosTalleres`, `modelo`, `tokensIn/out`, `createdAt` | Informes guardados y exportables |
| `ImportacionLote` | `tallerId`, `usuarioId`, `conversacionId?`, `origen` (EXCEL/CSV/TXT/PEGADO/CHAT), `estado` (ANALIZANDO/BORRADOR/CONFIRMADO/DESCARTADO/ERROR), `estructuraJson` (mapeo detectado), `totalFilas`, `chunksTotal`, `chunksHechos`, `resumenJson`, `createdAt`, `confirmadoAt?` | El lote y su progreso |
| `ImportacionFila` | `loteId`, `numero`, `estado` (NUEVO/ACTUALIZA/DUPLICADO/ERROR), `productoId?` (match), `confianza?`, `datosJson` (normalizados, editables), `origenJson?` (valores crudos), `camposIaJson?` (qué completó la IA + confianza), `error?`, `incluida`, índice `(loteId, estado)` | Una fila por producto: la previsualización persistida y paginable |

Nota de diseño: las filas van en tabla propia (no como JSON gigante en el
lote) porque con miles de filas hay que paginar en servidor, editar filas
sueltas y filtrar por estado sin reescribir megabytes. Los hallazgos de
auditoría no se persisten: se calculan en vivo y lo aplicado queda en
`AuditLog` (que ya guarda antes/después).

## 10. Seguridad, privacidad y costos

- **ADMIN verificado en servidor** en cada endpoint de IA (el menú oculto
  no basta; el shell ya bloquea no-ADMIN en cliente y la API repite la
  comprobación).
- **API Key cifrada en reposo** (AES-256-GCM, clave maestra en env del
  servidor); nunca viaja al cliente; jamás en logs ni en prompts.
- **Rate limit por usuario** (p. ej. 30 peticiones de IA/hora) con el
  patrón existente; contador de tokens visible en Configuración.
- **Humano en el loop:** ninguna escritura a la BD sin confirmación
  explícita sobre una previsualización. La IA propone; el ADMIN dispone.
- **Inyección de prompts:** el contenido del Excel y de la BD viaja como
  *datos* delimitados, con instrucción de tratarlos como contenido; el SQL
  de Fase 2 pasa el validador de solo lectura + rol restringido; la API
  Key nunca entra en contexto del modelo.
- **Archivos = entrada no confiable:** librerías mantenidas, topes de
  tamaño (10 MB) y filas (10.000/lote), chunks acotados.
- **Privacidad (decisión #8):** lo que el modelo ve sale hacia el
  proveedor. Mitigaciones: informes con agregados (no datos crudos de
  clientes), en importación solo candidatos similares compactos, `LIMIT`
  en pregunta libre.
- **Costos:** modelo económico por defecto, contexto mínimo por llamada,
  estimación previa en importaciones, contadores por funcionalidad.

## 11. Fases de implementación

| Fase | Contenido | Entregable visible |
|---|---|---|
| **F1** | Dependencias + cifrado AES-GCM + `AiConfig` + adaptador de proveedores (modelos en vivo + fallback curado) + pestaña "IA" en Configuración | Configurar proveedor, key y modelo; probar conexión real |
| **F2** | Módulo IA en shell (ADMIN, Alt+8): chat base con conversaciones persistidas, chips de acción, tarjetas, enrutador de intención (ayuda y disparo de acciones) | El chat funciona: pregunta "¿qué sabes hacer?" y dispara acciones (las de fases siguientes se van activando) |
| **F3** | Acción **Reportes**: 4–5 plantillas con agregados Prisma, redacción streaming, guardado en `AiInforme`, exportación MD/PDF, interruptor "todos los talleres" | Primeros informes reales |
| **F4** | Acción **Importar**: pipeline completo de §8 (parseo → comprensión IA → chunks con enriquecimiento → emparejamiento → previsualización persistida → confirmación con movimientos) | Importar un Excel real de miles de filas con revisión previa |
| **F5** | Acción **Auditoría**: reglas deterministas + normalización IA (reutiliza la de F4) + panel de hallazgos + correcciones aprobadas | Limpiar inventario con diffs y aprobación |
| **F6** | **Pregunta libre** (texto→SQL validado + rol solo lectura) + endurecimiento: contadores, límites por usuario, purga de conversaciones, PDF de informes | Preguntar cualquier cosa a los datos |

Cada fase termina desplegable con `migrate deploy` (flujo de los informes
anteriores; ojo con el `db:push --accept-data-loss` actual: para estos
cambios aditivos conviene pasar ya al flujo de migraciones). Orden F4→F5
deliberado: la importación construye la normalización y el emparejamiento
difuso que la auditoría reutiliza.

## 12. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Fuga de la API Key | Cifrado en reposo, nunca al cliente, nunca en logs ni prompts |
| Excel con estructura rara (hojas múltiples, celdas combinadas, filas de totales) | Etapa 2 de comprensión IA con pregunta al usuario ante ambigüedad; si no puede, pedir CSV como fallback honesto |
| La IA completa un dato mal (precio absurdo, categoría incorrecta) | Todo campo IA va marcado con confianza y es editable; aviso de precio anómalo vs. similares; nada se guarda sin revisión |
| Costo imprevisto | Modelo económico default, estimación previa en importaciones, rate limit, contadores visibles |
| Importación interrumpida a mitad | Progreso por chunks persistido (`chunksHechos`); reanudar o descartar el lote; nada toca la BD hasta confirmar |
| Deriva stock ↔ movimientos en importaciones grandes | Cada alta con cantidad crea su movimiento ENTRADA en la misma transacción |
| SQL peligroso (F6) | Validador de solo lectura + rol DB restringido + LIMIT + timeout + tallerId forzado |
| Proveedor caído / key inválida | Probar conexión con diagnóstico; reportes degradan a "solo números, sin narrativa" |
| Esquema | Solo modelos nuevos; migraciones revisadas antes de aplicar (informes previos) |

## 13. Siguiente paso

El plan está cerrado: decisiones confirmadas, arquitectura definida,
modelo de datos diseñado y fases ordenadas. Cuando digas **"empieza"** (o
"empieza por F3", si quieres reordenar), arranco la implementación por F1
con el flujo seguro de migraciones, y cada fase queda usable antes de
pasar a la siguiente.

---

*Plan v2 generado el 27/12/2026 sobre el código real del proyecto
(`schema.prisma`, `shell.tsx`, `configuracion.tsx`, `http.ts`, `audit.ts`,
`rate-limit.ts`, `codigos.ts`, API de productos). Sin código escrito.*
