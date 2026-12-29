# INFORME F2 — Módulo «Inteligencia Artificial»: chat con acciones

**Proyecto:** Te Reparo · **Fase:** F2 de 6 (plan `docs/PLAN-MODULO-IA.md` §4)
**Fecha:** 27/12/2026 · **Base:** commit `23e62df` (fin de F1) · **Rama:** `main`

---

## Qué se implementó

El módulo **«Inteligencia Artificial»** aparece en el shell (solo ADMIN,
atajo **Alt + 8**): un chat con el asistente del negocio donde **todas las
conversaciones quedan persistidas** (retomables desde el panel Historial) y
un **enrutador de intención** decide si el mensaje dispara una acción o se
responde conversando. Los **chips de acción** (📊 Reportes · 📥 Importar ·
🧹 Auditoría) ya se muestran deshabilitados como adelanto; se activarán en
F3/F4/F5 sin cambios de UI.

Además esta fase dejó listo el esqueleto de todo el módulo: rate limit de
IA (30 llamadas/hora por usuario), auditoría de cada interacción y el
manejo honesto de errores del proveedor (si la key falla, el chat avisa en
vez de romperse).

## Commits de la fase

| Commit | Descripción |
|---|---|
| `3f13982` | Modelos `AiConversacion`/`AiMensaje` + migración aditiva `ia_conversaciones` |
| `3a413ed` | Núcleo conversacional (`chat.ts`: system prompt con contexto, enrutador de intención) + rate limit 30/h |
| `8ef74ef` | Fixes de tipos en `chat.ts` (usage del SDK v5, rol→role, campo `fecha` de Venta) + excluir `docs/cambios` de tsc |
| `daabc10` | API `/api/ia/chat` (enrutador + persistencia + rate limit) y `/api/ia/conversaciones` (lista/detalle/borrado) |
| `4aa8fbd` | Módulo «Inteligencia Artificial» en el shell (chat, chips, historial, Alt+8 solo ADMIN) |

## Archivos creados

| Archivo | Contenido |
|---|---|
| `src/lib/ia/chat.ts` | `systemPrompt()` (identidad + reglas + **contexto de agregados del negocio**, nunca datos crudos), `enrutarIntencion()` (llamada barata que clasifica en RESPONDER/ACCION con parámetros, solo acciones disponibles), `responder()` (respuesta con historial de 12 mensajes), `tituloDe()` |
| `src/lib/ia/rate-limit-ia.ts` | Rate limit en memoria: 30 llamadas IA/hora por usuario, contador de tokens, `estadoLlamadasIa()` para la UI |
| `src/app/api/ia/chat/route.ts` | POST: rate limit → guardar mensaje → enrutador → ACCION (tarjeta con parámetros, sin 2ª llamada) o RESPONDER (generación con historial). Todo persistido en `AiMensaje` con tokens. Error del proveedor → respuesta útil sin perder el mensaje |
| `src/app/api/ia/conversaciones/route.ts` | GET lista (50 recientes) / DELETE (solo conversaciones propias, con auditoría) |
| `src/app/api/ia/conversaciones/[id]/route.ts` | GET detalle con todos los mensajes (para retomar) |
| `src/components/te-reparo/modules/ia.tsx` | El módulo: burbujas de chat (usuario/asistente), tarjetas de acción, chips deshabilitados con tooltip «próxima actualización», auto-scroll, indicador «Pensando…», badge de llamadas restantes, panel lateral (Sheet) de historial con borrar |
| `src/components/te-reparo/modules/ia-acciones.ts` | Catálogo de acciones para la UI (duplicado deliberado del servidor: la UI no debe importar Prisma/crypto) |
| `prisma/migrations/20261227233233_ia_conversaciones/migration.sql` | `CREATE TABLE` AiConversacion + AiMensaje, índices y FK `ON DELETE CASCADE` (100% aditiva) |

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `prisma/schema.prisma` | + modelos `AiConversacion` (usuarioId/tallerId String, patrón AuditLog) y `AiMensaje` (rol, contenido, tipoTarjeta, payloadJson, accionJson, tokensIn/Out) |
| `src/components/te-reparo/shell.tsx` | + entrada NAV `ia` (roles ADMIN, alt 8), import `BrainCircuit`/`Ia`, atajo alt+8 con guard de rol, render `<Ia />` |
| `src/lib/atajos.ts` | + Alt+8 en `ATAJOS_GLOBAL` y en `VISTA_POR_ALT` |
| `tsconfig.json` | + exclude `docs/cambios` (las copias de respaldo rompían tsc con sus imports relativos) |

> **Estructura de esta carpeta:** espejo del árbol del repositorio — cada
> archivo creado/modificado está en su ruta original.

## Cambios en la base de datos

- **Ninguna tabla existente se tocó.** Migración `ia_conversaciones`:
  2 `CREATE TABLE` + 2 índices + 1 FK con `ON DELETE CASCADE`
  (borrar una conversación borra sus mensajes).
- Para producción (Railway): `bunx prisma migrate deploy` (misma receta de
  F1; conexión UNPOOLED).

## Seguridad y costos

1. **ADMIN verificado en servidor** en los 3 endpoints nuevos (el ítem de
   menú oculto no basta). Verificado: VENDEDOR → 403 en `/api/ia/chat`.
2. **Aislamiento por usuario:** solo se leen/borran conversaciones propias
   (verificado: borrar la de otro ADMIN → 403).
3. **Rate limit:** 30 llamadas IA/hora por usuario (enrutador + respuesta
   cuentan 2); la UI muestra las restantes y el 429 se traduce a mensaje
   claro.
4. **Prompt injection mitigado:** el contexto del negocio son agregados
   (contadores), el mensaje del usuario se acota a 500 chars en el
   enrutador, y las acciones solo se aceptan del catálogo disponible.
5. **Auditoría:** `CHAT_IA`, `ACCION_IA` y `BORRAR_CONVERSACION_IA`
   registrados (verificado en `AuditLog`).

## Verificaciones realizadas

- ✅ `tsc --noEmit`: 0 errores en código F2. `eslint` de archivos nuevos: limpio.
- ✅ **Build de producción** exitoso; las 6 rutas `/api/ia/*` aparecen.
- ✅ Integración con dev server + login admin:
  - Chat sin configurar proveedor → respuesta útil «configure el proveedor
    en Configuración → IA», conversación creada y mensaje persistido.
  - Rate limit cuenta (29 restantes tras 1 llamada) y se devuelve al cliente.
  - `GET /api/ia/conversaciones` → lista con título automático del primer
    mensaje; `GET /[id]` → mensajes en orden.
  - VENDEDOR → 403; ADMIN B borrando conversación de ADMIN A → 403.
  - `DELETE` propio → `{ok:true}` + cascade + auditoría OK.
- ⚠️ **Sin probar: conversación real con un proveedor IA** (no hay API Key
  en el sandbox). El enrutador y `responder()` se probarán con key real en
  F3; los caminos de error ya están verificados.

## Limitaciones conocidas (por diseño)

- Si el proveedor falla, el mensaje de disculpa NO se persiste como
  ASSISTANT (solo se devuelve). El mensaje del usuario sí queda guardado.
  En F3 se persistirá también la nota de error.
- Los chips Reportes/Importar/Auditoría están deshabilitados (llegan en
  F3/F4/F5); el enrutador degrada peticiones de acciones no disponibles a
  respuesta conversacional.

## Qué sigue (F3)

Acción **Reportes**: 4–5 plantillas (ventas por período/taller, top
productos, inventario valorizado, resumen diario) con agregados Prisma,
redacción por la IA, guardado en `AiInforme` (nueva tabla), exportación
MD/PDF y el interruptor «incluir todos los talleres». El chip 📊 se
activará y el enrutador ya disparará `REPORTE` con parámetros.
