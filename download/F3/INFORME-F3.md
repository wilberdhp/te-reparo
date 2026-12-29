# INFORME F3 — Módulo «Inteligencia Artificial»: acción Reportes

**Proyecto:** Te Reparo · **Fase:** F3 de 6 (plan `docs/PLAN-MODULO-IA.md` §6)
**Fecha:** 30/12/2026 · **Base:** commit `b298df1` (fin de F2 + carpeta `download/`) · **Rama:** `main`

---

## Qué se implementó

La acción **📊 Reportes** quedó operativa en el chat del asistente (solo
ADMIN). El principio rector del plan §6 se cumple al pie de la letra:
**el servidor calcula todos los agregados con Prisma (cifras exactas) y la
IA SOLO redacta el análisis** — nunca inventa números porque los números no
los calcula ella.

Al pedir un informe («dame el informe de ventas de diciembre», el chip
📊 o el menú de acciones), la tarjeta abre un formulario con: **plantilla**
(5 disponibles), **período** (desde/hasta, prellenado a partir de lo que
entendió el enrutador: «diciembre» → 01/12–hoy) y el interruptor
**«incluir todos los talleres»** (comparativa entre talleres). Al generar,
el informe **se escribe en vivo en la burbuja del chat (streaming)**,
queda **persistido** (`AiInforme` + mensaje en la conversación) y se puede
**exportar a Markdown o imprimir/guardar como PDF** con la misma mecánica
de impresión de los tickets. El panel Historial lista ahora también los
informes generados, reabribles con un clic sin gastar llamadas.

## Las 5 plantillas (§6.1–§6.5)

| Plantilla | Qué agrega (todo con Prisma/SQL, tasas y zona horaria del negocio) |
|---|---|
| **Ventas del período** | Total facturado y ticket promedio, por estado, cobros por método+moneda (`PagoVenta`), mejores días, vendedores top, devoluciones, comparativa por taller |
| **Top productos** | Unidades netas (vendidas − devueltas) e importe por producto (top 15), concentración de los 5 primeros, unidades por categoría, más devueltos |
| **Stock muerto** | Productos con existencias sin NINGÚN movimiento en 60 días (SQL `GROUP BY MAX(fecha)`, los recién dados de alta no cuentan), valor inmovilizado a costo con tasas vigentes, por categoría y por taller, top 12 por valor |
| **Rentabilidad por categoría** | Stock a costo vs. a precio (convertido a CUP con `TasaCambio` vigente), margen CUP y % por categoría, productos a pérdida (precio ≤ costo) y sin costo registrar |
| **Garantías y devoluciones** | Reclamaciones por tipo/técnico/producto, **tasa de fallas** (garantías ÷ unidades netas del técnico), devoluciones por motivo y producto |

Cada informe se redacta con estructura obligatoria: **Resumen ejecutivo ·
Hallazgos · Anomalías · Recomendaciones**, en español cubano sobrio, con la
regla inviolable de usar exclusivamente las cifras del bloque DATOS.

## Commits de la fase

| Commit | Descripción |
|---|---|
| `b298df1` | Carpeta `download/` completa al repo (99 archivos: informes históricos, backups F1/F2, capturas, seeds, guías) |
| `9841e79` | Modelo `AiInforme` (informes persistidos) + migración aditiva `ia_informes` |
| `2a72c54` | Núcleo de reportes: 5 plantillas con agregados Prisma + digest para redacción (excluye de tsc las copias de respaldo y scripts one-off) |
| `74fb1d0` | API `/api/ia/reportes`: POST con redacción en streaming (NDJSON) + persistencia; GET lista y GET `[id]` |
| `affe380` | Chip 📊 activo: formulario en la tarjeta, redacción en vivo, exportación .md/PDF, historial de informes; disculpa por error del proveedor ahora persistida (limitación documentada de F2) |
| `5694d41` | Fixes de verificación: `ApiError` 400 en períodos, día civil local (no UTC), prefill recortado a hoy, sin botones de exporte en informes fallidos |

## Archivos creados

| Archivo | Contenido |
|---|---|
| `prisma/migrations/20261230101010_ia_informes/migration.sql` | `CREATE TABLE` AiInforme + 2 índices (100% aditiva) |
| `src/lib/ia/reportes.ts` | El corazón de F3: catálogo de plantillas, `validarPeriodo()` (ventana civil, tope 400 días), `calcularReporte()` por plantilla (agregados con Decimal, digest en español formateado), `promptRedaccion()` (system redactor con regla de no inventar cifras) |
| `src/app/api/ia/reportes/route.ts` | POST: rate limit (1 llamada) → agregados → `streamText` → NDJSON (meta/chunk/error/fin) → persiste `AiInforme` + tarjeta en la conversación + auditoría `INFORME_IA`; si el stream se corta guarda lo generado como PARCIAL. GET: últimos 30 informes con taller/autor + catálogo |
| `src/app/api/ia/reportes/[id]/route.ts` | GET de un informe completo (reabrir desde el historial sin gastar IA) |
| `scripts/sembrar-datos-f3.ts` | Datos de prueba realistas (6 ventas nov–dic, pagos mixtos, devolución parcial, 2 garantías, stock muerto de agosto, productos a pérdida/sin costo) — solo desarrollo |
| `scripts/probar-reportes-f3.ts` | Ejecuta las 5 plantillas × {taller, todos} y valida el digest — solo desarrollo |
| `scripts/verificar-f3.sh` | Verificación de integración por HTTP: 17 chequeos (login, roles, Zod, 503 útil, 404, persistencia, lista con autor/taller) |

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `prisma/schema.prisma` | + modelo `AiInforme` (usuarioId/tallerId String patrón AuditLog; tallerId NULL = todos los talleres) |
| `src/lib/ia/chat.ts` | Acción REPORTE `disponible: true`; el enrutador extrae `plantilla`/`periodo` en lenguaje natural; system prompt orienta los análisis hacia los informes |
| `src/app/api/ia/chat/route.ts` | La disculpa por error del proveedor se **persiste como ASSISTANT** (en el enrutador y en la redacción) — limitación documentada de F2 |
| `src/components/te-reparo/modules/ia.tsx` | Burbuja REPORTE con formulario (plantilla/fechas/interruptor, prefill del enrutador), streaming NDJSON con parseo línea a línea, markdown (react-markdown) con tablas, botones Descargar .md e Imprimir/PDF (diálogo `.solo-impresion.informe-impresion`), lista «Informes generados» en el panel Historial |
| `src/components/te-reparo/modules/ia-acciones.ts` | Espejo UI de las 5 plantillas; `plantillaDeTexto()` y `rangoDeTexto()` (meses, «últimos N días», «este mes/año», semanas; nunca devuelve fechas futuras) |
| `src/app/globals.css` | Regla `@media print` para `.informe-impresion` (formato documento A4) |
| `tsconfig.json` | Exclude: `download/` (copias de respaldo), `scripts/migrar-sqlite-a-postgres.ts` + 2 qa-scripts legacy y `tests/` (preexistente, usan `bun:test`) — `tsc --noEmit` queda limpio |

> **Estructura de esta carpeta:** espejo del árbol del repositorio — cada
> archivo creado/modificado está en su ruta original.

## Cambios en la base de datos

- **Ninguna tabla existente se tocó.** Migración `ia_informes`: 1
  `CREATE TABLE` + 2 índices.
- Para producción (Railway): `bunx prisma migrate deploy` (misma receta de
  F1/F2; conexión UNPOOLED).

## Seguridad y costos

1. **ADMIN verificado en servidor** en los 3 endpoints nuevos (VENDEDOR →
   403, verificado). El taller se valida con `requireTaller` cuando el
   informe no abarca todos.
2. **Rate limit:** cada informe consume **1 llamada** (la redacción); los
   agregados son gratis. Reabrir informes guardados no consume nada.
3. **Anti-alucinación:** la IA recibe solo el digest con cifras ya
   calculadas y formateadas; el system prompt prohíbe recalcular o
   inventar; los datos crudos nunca van al modelo (solo agregados).
4. **Privacidad:** sin nombres de clientes en los digests; operarios y
   vendedores por nombre de pila (necesario para el análisis).
5. **Auditoría:** `INFORME_IA` con plantilla/período/tokens/parcial en
   cada generación (verificado en `AuditLog`).
6. **Robustez:** error del proveedor antes del stream → 503 útil (JSON);
   corte a mitad → el informe parcial se guarda marcado PARCIAL y la UI lo
   señala; desconexión del cliente → el informe igual queda persistido.

## Verificaciones realizadas

- ✅ `tsc --noEmit`: 0 errores. `eslint` de archivos nuevos/modificados: limpio.
- ✅ **Build de producción** exitoso; `/api/ia/reportes` y `/api/ia/reportes/[id]` aparecen.
- ✅ Agregados (script `probar-reportes-f3.ts`, datos sembrados): las 5
  plantillas × {taller, todos los talleres} producen digests coherentes
  (6 ventas / 2.900 CUP / 13 u netas / 2 garantías / stock muerto
  detectado con las entradas de agosto; valorizaciones a costo cotejadas
  a mano contra SQL directo).
- ✅ **Integración HTTP** (`scripts/verificar-f3.sh`): 17/17 — login ADMIN,
  catálogo de 5 plantillas, 503 útil sin proveedor, 400 en plantilla
  desconocida/período invertido/>400 días, 403 VENDEDOR, 404 informe
  inexistente, disculpa del chat persistida como ASSISTANT, informe
  sembrado legible por id y en lista con autor y taller resueltos.
- ✅ **UI en navegador real** (agent-browser): chip 📊 habilitado (📥 y 🧹
  deshabilitados), tarjeta-formulario con prefill («diciembre» →
  01/12–29/12, plantilla Ventas), Generar → burbuja Falló con mensaje
  útil (camino sin proveedor), informe GENERADO con markdown/negritas y
  botones de exporte, diálogo de impresión con encabezado Te Reparo,
  sección «Informes generados» en el Historial. Sin errores de consola.
- ⚠️ **Sin probar: redacción real con un proveedor IA** (no hay API Key en
  el sandbox). El `streamText` + NDJSON + persistencia se probaron por
  sus demás caminos (errores, tipos, build); con key real se validará en
  la primera generación del usuario.

## Limitaciones conocidas (por diseño)

- El stock muerto usa 60 días fijos (constante `DIAS_SIN_MOVIMIENTO`);
  hacer configurable el N es un ajuste menor para una fase posterior.
- Las plantillas 6–8 del plan (liquidaciones, clientes recurrentes,
  transferencias) quedan para después de F4/F5, como prevé el plan.
- Reabrir un informe desde el Historial lo muestra como mensaje de vista
  en el chat actual; no se reinserta en la conversación original (el
  original ya lo tiene persistido).

## Qué sigue (F4)

Acción **Importar**: pipeline completo de §8 (parseo xlsx/CSV/TXT →
comprensión de la estructura por IA → chunks de 50 filas con
enriquecimiento → emparejamiento en cascada código exacto → código de
barras → difuso → nuevo → previsualización persistida → confirmación con
movimientos ENTRADA). El chip 📥 se activará reutilizando la tarjeta y el
flujo de streaming montados en F3.
