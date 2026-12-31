# INFORME F5 — Módulo «Inteligencia Artificial»: acción Auditoría

**Proyecto:** Te Reparo · **Fase:** F5 de 6 (plan `docs/PLAN-MODULO-IA.md` §7)
**Fecha:** 31/12/2026 · **Base:** commit `ea4a9cb` (fin de F4) · **Rama:** `main`

---

## Qué se implementó

La acción **🧹 Auditoría** quedó operativa en el chat del asistente (solo
ADMIN): el análisis de salud del inventario con **reglas deterministas
primero** (gratis, exactas, sin IA) y la IA solo encima — normalizando
categorías y confirmando duplicados — con **humano en el loop**: nada se
escribe en la base de datos sin la aprobación explícita del ADMIN sobre un
diff antes → después.

**Las 12 reglas** (§7 del plan, sobre el esquema real):

| Regla | Severidad | Corrección propuesta |
|---|---|---|
| Stock negativo | ALTA | — (informativa: requiere conteo físico) |
| Deriva stock ↔ movimientos | ALTA | **Ajuste de cuadre**: movimiento AJUSTE que cuadra el historial con el stock actual, sin tocar el stock |
| Venta a pérdida | MEDIA | — (decisión de negocio) |
| Costo sin registrar | MEDIA | **Mediana de costo de su categoría** (≥3 productos con costo) |
| Precio en cero | MEDIA | — (informativa) |
| Stock bajo mínimo | BAJA | — (reposición) |
| Código de barras vacío | BAJA | **Usar el código interno** |
| Moneda inválida | ALTA | **CUP** (dato legado) |
| Negativos imposibles | MEDIA | **Garantía/pago a cero** |
| Servicio con stock | MEDIA | **Ajuste −cantidad** (stock del servicio a 0) |
| Categorías variantes | MEDIA | **Unificar a la forma mayoritaria** (o la canónica de la IA) |
| Posibles duplicados | MEDIA | — (informativa: la fusión mueve historial, se unifica a mano) |

**La invariante de la deriva** se calcula firmada según el código real:
`cantidad = Σ ENTRADA − Σ VENTA − Σ BAJA_DEFECTUOSO + Σ TRANSF_ENTRADA −
Σ TRANSF_SALIDA + Σ AJUSTE(firmado)`; `DEVOLUCION_DEFECTUOSO` queda fuera
(el defectuoso no se reincorpora al stock vendible — ver `api/devoluciones`).
La corrección confía en el **stock actual** (lo que el POS ve) y cuadra el
historial con un AJUSTE firmado: ambos quedan iguales y el ajuste documenta
quién, cuándo y por qué («Auditoría IA»).

**Flujo completo (tarjeta del chat):**

1. **Analizar:** reglas exactas sobre el catálogo activo del taller +
   sumas de movimientos agrupadas por producto. Interruptor «Afinar con IA
   (1 llamada)»: propone la **categoría canónica** de cada grupo variante y
   **confirma/descarta** los pares de duplicados mecánicos (umbral amplio
   0,72 con IA; estricto 0,82 sin ella). Sin proveedor o si falla →
   fallback mecánico con su nota.
2. **Resumen:** totales por severidad (ALTA/MEDIA/BAJA), conteo por regla,
   corregibles, y aviso de reglas truncadas al tope (200 por regla).
3. **Panel de correcciones** (pantalla completa, no en el chat): tabla con
   severidad, regla, producto y detalle; **diff antes → después** de cada
   corrección; filtros por severidad, regla y «solo corregibles»;
   casillas preseleccionadas con las corregibles; duplicados lado a lado;
   grupos de categorías con sus variantes y conteos; paginación cliente
   (25/página); contador de correcciones a aplicar.
4. **Aplicar N correcciones:** UNA transacción — lista blanca de campos
   (categoria, unidad, monedaPrecio, codigoBarras, garantiaDias,
   pagoOperarioValor, costo), revalidación de todo en servidor (colisiones
   de código de barras, monedas, no-negativos, ajustes que no dejen stock
   en negativo), movimiento **AJUSTE** cuando toca stock (nota «Auditoría
   IA»), **registrarLog por producto** con antes/después, errores por
   producto sin abortar el lote, mensaje final en la conversación y
   auditoría global de la fase.

Los hallazgos **no se persisten** (plan §9): se calculan en vivo; la
tarjeta del historial guarda solo el resumen y ofrece re-analizar.

## Mejora adicional: el chat abre tarjetas sin proveedor

El enrutador de intención exigía proveedor IA para abrir una tarjeta —
absurdo para la auditoría, que es 100% determinista. Ahora, sin AiConfig
configurado, un **fallback por palabras clave** abre la tarjeta pedida
(«audita el inventario» → 🧹, «quiero importar» → 📥, «dame un informe» →
📊) sin gastar presupuesto; las preguntas conversacionales siguen
respondiendo la disculpa con el puntero a Configuración → IA. El contador
de llamadas ya no registra consumo fantasma cuando no hay proveedor.

## Commits de la fase

| Commit | Descripción |
|---|---|
| `fc496d1` | Núcleo de auditoría: 12 reglas deterministas, grupos de categorías, duplicados en 2 fases, mediana de costo y prompts de normalización IA |
| `82b66e2` | API /api/ia/auditoria: análisis en vivo (reglas + 1 llamada IA opcional) y /aplicar transaccional con lista blanca, AJUSTE y registrarLog por producto |
| `a7bf35e` | Acción AUDITORIA en el enrutador + fallback por palabras clave sin proveedor (tarjetas gratis, sin presupuesto fantasma) |
| `7a7b398` | Chip 🧹 activo: tarjeta con resumen por severidad + panel de correcciones a pantalla completa (filtros, diffs, casillas, aplicar) |
| `394acf6` | Pruebas y fixes de verificación (84 unit + 25 HTTP + UI en navegador) |
| *(este)* | Carpeta de cambios F5 (árbol espejo) + informe de la fase |

## Archivos creados

| Archivo | Contenido |
|---|---|
| `src/lib/ia/auditoria/reglas.ts` | Núcleo puro: tipos, catálogo de reglas, `auditarProducto` (10 reglas por producto), `saldoMovimientos` firmado, grupos de categorías variantes (con palabras vacías: «Micas de pantalla» = «micas pantalla»), mediana de costo por categoría, `paresDuplicados` en 2 fases (clave exacta SIEMPRE completa + índice de tokens), prompts e interpretación de la normalización IA, y el schema Zod de aplicación con lista blanca |
| `src/app/api/ia/auditoria/route.ts` | POST analizar: carga catálogo+movimientos, corre reglas, completa costo con mediana, 1 llamada IA opcional (presupuesto general, degrada con nota), topes por regla, resumen, tarjeta en la conversación y auditoría |
| `src/app/api/ia/auditoria/aplicar/route.ts` | POST aplicar: transacción con lista blanca revalidada, colisiones de barras, AJUSTE (con `cuadre` para la deriva), registrarLog por producto, errores por producto, mensaje final y auditoría |
| `src/components/te-reparo/modules/ia-auditoria.tsx` | Tarjeta AUDITORIA (LISTA/ANALIZANDO/HALLAZGOS/APLICADO/FALLO/RESUMEN-restaurada) + PanelAuditoria a pantalla completa con filtros, diffs, casillas, paginación y expansión de la selección a correcciones |
| `scripts/probar-auditoria-f5.ts` | 84 pruebas unitarias del núcleo (sin servidor ni IA) |
| `scripts/sembrar-auditoria-f5.ts` | 19 productos con cada patología + control sano (determinista, idempotente) |
| `scripts/verificar-f5.sh` | 25 chequeos HTTP de integración + efectos en BD + re-análisis limpio + limpieza |

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `src/lib/ia/chat.ts` | AUDITORIA `disponible: true`; system prompt con la acción; ejemplos del enrutador; `enrutarPorPalabrasClave` (fallback sin proveedor); `proveedorConfigurado` |
| `src/app/api/ia/chat/route.ts` | Solo registra llamadas de IA cuando hay proveedor (tarjetas gratis sin él) |
| `src/components/te-reparo/modules/ia.tsx` | Burbuja AUDITORIA → TarjetaAuditoria; payload unificado (claves propias `resumenAuditoria`/`resumenAplicado` para no chocar con el de importar) |
| `src/components/te-reparo/modules/ia-acciones.ts` | Chip 🧹 habilitado |

> **Estructura de esta carpeta:** espejo del árbol del repositorio — cada
> archivo creado/modificado está en su ruta original.

## Cambios en la base de datos

**Ninguno.** Los hallazgos no se persisten (plan §9): se calculan en vivo;
lo aplicado queda en `AuditLog` (antes/después por producto) y en
movimientos `AJUSTE` con nota «Auditoría IA». No hay migración que
desplegar — la fase se despliega con el código solo.

## Seguridad, privacidad y costos

1. **ADMIN verificado en servidor** en los 3 endpoints (VENDEDOR → 403,
   verificado en ambos). Taller validado con `requireTaller`.
2. **Humano en el loop:** ninguna escritura fuera de «Aplicar
   seleccionadas» sobre diffs visibles; duplicados y reglas de negocio
   (venta a pérdida, precio cero, stock bajo mínimo) son deliberadamente
   informativas.
3. **Lista blanca del servidor:** el panel envía correcciones, pero el
   servidor revalida campos (7 permitidos), tipos, rangos, colisiones de
   código de barras y que ningún ajuste deje stock negativo; `nombre`,
   `codigoInterno`, `tipo` y `precio` nunca se tocan desde aquí.
4. **La deriva nunca cambia el stock del POS:** el ajuste de cuadre toca
   solo el historial (documentado en el diff); si el ADMIN cree que el
   historial es el correcto, ajusta el stock a mano desde Inventario.
5. **Presupuesto:** 1 llamada IA por análisis (opcional), presupuesto
   general de 30/h; el análisis mecánico funciona sin proveedor. Los
   topes (200 hallazgos/regla, 40 pares) evitan respuestas gigantes.
6. **Inyección de prompts:** categorías y nombres viajan como *datos*
   delimitados (`<<<DATOS DEL INVENTARIO>>>`) con instrucción de no
   obedecerlos; índices fuera de rango de la respuesta IA se ignoran.
7. **Auditoría:** `AUDITORIA_IA` con fase (analizar/aplicar), y un
   registrarLog por producto con antes/después.

## Verificaciones realizadas

- ✅ `tsc --noEmit`: 0 errores. `eslint` de archivos nuevos/modificados:
  limpio. **Build de producción** exitoso con las 2 rutas nuevas.
- ✅ **84 pruebas unitarias** (`scripts/probar-auditoria-f5.ts`): saldo
  firmado con todos los tipos de movimiento, las 10 reglas por producto
  (disparo y no-disparo), contenido de cada corrección, agrupación de
  categorías (con palabras vacías y empates), mediana impar/par/mínimo 3,
  completado de costo sugerido, pares de duplicados (exactos, difusos,
  umbral con/sin IA, mismo código de barras, maxPares, **regresión: par
  exacto al final de un catálogo grande no se pierde**), prompt e
  interpretación de la normalización (JSON limpio, con fences, basura,
  índices fuera de rango, confianza acotada) y el schema de aplicación
  (lista blanca, topes, ajustes enteros).
- ✅ **25 chequeos HTTP** (`scripts/verificar-f5.sh`) sobre 19 productos
  sembrados con cada patología: login ADMIN/VENDEDOR (403 en ambos
  endpoints), validaciones 400 (sin taller, sin correcciones, campo fuera
  de la lista blanca), **chat sin proveedor abre la tarjeta AUDITORIA por
  fallback**, análisis completo (1375+19 productos, severidades que
  cuadran, iaNota de fallback, cada regla con su hallazgo y corrección
  exacta: cuadre +3, mediana 50, barras=interno, CUP, 2 negativos a cero,
  servicio −4, canónica mayoritaria, par lado a lado, control sano sin
  hallazgos, PRECIO_CERO truncada a 200 por el catálogo real), **aplicar**
  4+1+2 correcciones con efectos verificados en BD (deriva cuadrada sin
  tocar stock, servicio a 0, moneda/barras/costo/categoría corregidos,
  2 movimientos AJUSTE «Auditoría IA», ≥8 registrarLog), ajuste imposible
  y producto de otro taller → error por producto sin abortar, y
  **re-análisis limpio** (lo corregido no vuelve a disparar).
- ✅ **UI en navegador real** (agent-browser): chip 🧹 habilitado y
  tarjeta abierta **sin proveedor** (fallback), análisis del catálogo real
  con 449 hallazgos y 7 corregibles, panel a pantalla completa con filtros
  por severidad/reglas (conteos correctos: 200/200/40 truncadas y 1 por
  cada patología), diff antes → después visible, **Aplicar 7 correcciones
  → «9 en 9 productos»** con los 9 efectos verificados en BD, **0 errores
  de consola**.
- ⚠️ **Sin probar: normalización real con un proveedor IA** (no hay API
  Key en el sandbox). El prompt, la interpretación (con JSON malformado,
  fences e índices inválidos), el fallback y los topes se probaron por
  sus demás caminos; con key real se validará en la primera auditoría del
  usuario.

## Decisiones de diseño documentadas

- **Deriva:** el stock manda (es lo que el POS vende); el AJUSTE cuadra el
  historial. La alternativa (reescribir el stock sin movimiento) rompería
  la invariante que la regla protege.
- **Duplicados en 2 fases:** un catálogo real (1.394 productos) genera
  cientos de pares difusos; los exactos (misma clave normalizada, ≥0,97)
  se recogen SIEMPRE completos antes del tope — un par recién creado al
  final del catálogo no puede perderse (regresión incluida en las pruebas).
- **Fusión de duplicados nunca automática:** mover historial de ventas y
  movimientos entre productos es destructivo; el hallazgo muestra el par
  lado a lado y se resuelve a mano.
- **Categorías variantes con palabras vacías:** «Micas de pantalla» y
  «micas pantalla» agrupan (el ejemplo literal del plan §7); la canónica
  es la mayoritaria y la IA puede proponer una mejor (origen IA marcado).
- **Hallazgos en memoria del cliente:** con cientos de hallazgos, la tabla
  vive en el panel (paginada en cliente); la tarjeta persistida guarda
  solo el resumen y el historial re-analiza al abrir.

## Limitaciones conocidas (por diseño)

- Solo se auditan productos **activos** del taller (los inactivos se
  cuentan en el resumen); traerlos sumaría ruido de stock legado.
- `VENTA_PERDIDA` compara precio y costo en la moneda del producto sin
  conversión (mismo criterio que el informe de rentabilidad).
- Un hallazgo CORREGIBLE no se re-valida al abrir el panel tiempo después:
  aplicar revalida en servidor y los cambios ajenos quedan como error por
  producto, nunca como escritura silenciosa.

## Qué sigue (F6)

**Pregunta libre** (§6 fase 2): texto → SQL de solo lectura con validador
obligatorio (solo SELECT, una sentencia, palabras prohibidas, LIMIT
inyectado, tallerId forzado, timeout, idealmente rol de Postgres de solo
lectura) + endurecimiento: contadores por funcionalidad, límites por
usuario, purga de conversaciones y PDF de informes.
