# INFORME F1 — Fundación del módulo IA: configuración del proveedor

**Proyecto:** Te Reparo · **Fase:** F1 de 6 (plan `docs/PLAN-MODULO-IA.md`)
**Fecha:** 27/12/2026 · **Base:** commit `d85916a` (v0.7.0) · **Rama:** `main`

---

## Qué se implementó

F1 establece la base del módulo de Inteligencia Artificial: la configuración
del proveedor (OpenAI / Google Gemini / Anthropic) con API Key **cifrada en
la base de datos**, selección de modelo con **lista en vivo** de lo que esa
key puede usar (más fallback curado) y **prueba de conexión** real. Todo
visible solo para ADMIN, en la pestaña nueva «IA» de Configuración.

Además, esta fase dejó listo el **flujo de migraciones de Prisma** (antes el
proyecto usaba `db:push --accept-data-loss`), que protege los datos de
producción en Railway en todas las fases siguientes.

## Commits de la fase

| Commit | Descripción |
|---|---|
| `5064cb9` | Plan maestro del módulo IA (F1–F6) en `docs/PLAN-MODULO-IA.md` |
| `5074118` | Baseline de migraciones Prisma (`0_init`: esquema v0.7.0, registrado sin ejecutar SQL) |
| `5b49bb0` | Modelo `AiConfig` (key cifrada en BD) + migración aditiva `ai_config` |
| `b35024f` | Cifrado AES-256-GCM para la API Key (`src/lib/ia/cifrado.ts`) |
| `758929b` | Dependencias AI SDK (`ai` + `@ai-sdk/openai` + `@ai-sdk/google` + `@ai-sdk/anthropic`) |
| `08eb4a7` | Adaptador unificado de proveedores (modelos en vivo + fallback + prueba de conexión) |
| `8140d7a` | API routes `/api/ia/config`, `/api/ia/modelos`, `/api/ia/probar` |
| `4e9512d` | Pestaña «IA» en Configuración |

## Archivos creados

| Archivo | Contenido |
|---|---|
| `src/lib/ia/cifrado.ts` | Cifrado/descifrado AES-256-GCM (formato `iv:tag:datos` en base64) + hint `••••1234` + `cifradoDisponible()`. La clave maestra vive solo en `AI_ENC_KEY` (entorno del servidor) |
| `src/lib/ia/proveedores.ts` | Adaptador unificado: `listarModelos()` (catálogo en vivo por proveedor con filtro de modelos no conversacionales y etiqueta de costo ECONOMICO/PREMIUM, fallback curado si falla), `probarConexion()` (llamada mínima con latencia), `crearModelo()` para el SDK, traducción de errores a español |
| `src/app/api/ia/config/route.ts` | GET (estado sin key) / PATCH (guardar proveedor+key+modelo; key vacía = conservar; auditoría `GUARDAR_CONFIG_IA` sin exponer el secreto) |
| `src/app/api/ia/modelos/route.ts` | POST: lista de modelos con la key del formulario o la guardada |
| `src/app/api/ia/probar/route.ts` | POST: prueba real de conexión; registra `ultimaPruebaOk/At` y audit `PROBAR_CONEXION_IA` |
| `src/components/te-reparo/modules/config-ia.tsx` | Pestaña «IA»: selects de proveedor/modelo con badges de costo, campo password para la key (nunca se rellena), botones Modelos / Probar conexión / Guardar (Ctrl+S), aviso de privacidad |
| `prisma/migrations/0_init/migration.sql` | Baseline: todo el esquema v0.7.0 como primera migración |
| `prisma/migrations/20261227231155_ai_config/migration.sql` | `CREATE TABLE "AiConfig"` (100% aditiva) |
| `docs/PLAN-MODULO-IA.md` | Plan maestro v2 (decisiones confirmadas §1) |

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `prisma/schema.prisma` | + modelo `AiConfig` (fila única `id="unico"`, `apiKeyCifrada`, `apiKeyHint`, `modeloPrincipal`, `activo`, `ultimaPruebaOk/At`) |
| `src/lib/validaciones.ts` | + `aiConfigSchema` (Zod: proveedor enum, key opcional ≥20, modelo requerido) |
| `src/components/te-reparo/modules/configuracion.tsx` | + import `ConfigIA`, TabsTrigger `ia`, TabsContent con `<ConfigIA />` |
| `.env.example` | + documentación de `AI_ENC_KEY` (generación, advertencia si se pierde) |
| `package.json` / `bun.lock` | + dependencias AI SDK (4 paquetes) |

> **Estructura de esta carpeta:** espejo del árbol del repositorio — cada
> archivo creado/modificado está en su ruta original (`src/…`, `prisma/…`),
> con `env.example` en la raíz (el `.env.example` real).

## Cambios en la base de datos

- **Ninguna tabla existente se tocó.** La única migración de datos es
  `CREATE TABLE "AiConfig"`.
- Se creó el **baseline** `0_init` (esquema completo v0.7.0). En la BD local
  se aplicó con `migrate reset` (base de desarrollo recién creada, sin
  datos). **Para Railway:** `DATABASE_URL=<url pública directa> bunx prisma
  migrate resolve --applied 0_init` (la BD ya tiene el esquema del
  `db:push`; así queda registrada sin ejecutar nada) y después `bunx prisma
  migrate deploy` aplicará `ai_config`.
- El script `db:push` con `--accept-data-loss` sigue existiendo en
  `package.json` pero ya no se usa para cambios de esquema.

## Seguridad implementada

1. **Roles en servidor:** los 3 endpoints exigen `requireAuth(req, ['ADMIN'])`;
   verificado: VENDEDOR → 403, sin sesión → 401 (con registro DENEGADO en
   auditoría).
2. **API Key:** viaja del navegador al servidor una sola vez (PATCH), se
   guarda cifrada (AES-256-GCM, verificado en BD: se almacena
   `iv:tag:datos`, nunca texto plano), y **jamás vuelve al cliente** (el GET
   solo devuelve `apiKeyHint`). No aparece en logs ni en auditoría.
3. **Auditoría:** `GUARDAR_CONFIG_IA` y `PROBAR_CONEXION_IA` registrados con
   antes/después (sin el secreto).
4. **Si falta `AI_ENC_KEY`:** la UI lo avisa y el PATCH rechaza con 503 en
   vez de guardar la key sin cifrar.

## Verificaciones realizadas

- ✅ Test unitario del cifrado: cifra/descifra correcto, hint correcto,
  **rechaza clave maestra equivocada** (tag GCM).
- ✅ `tsc --noEmit`: 0 errores en el código de F1 (los 39 preexistentes de
  `scripts/` y `tests/` sin cambios).
- ✅ `eslint` de los archivos nuevos: limpio.
- ✅ Integración con dev server + login admin:
  - `GET /api/ia/config` vacía → `{configurada:false, cifradoDisponible:true}`
  - `PATCH` con key de prueba → guardada, hint `••••cdef`, key en BD cifrada
  - `POST /api/ia/modelos` con key falsa → fallback curado + `fuente:"FALLBACK"`
  - `POST /api/ia/probar` con key falsa → `{ok:false}` con mensaje del
    proveedor traducido (sin crash)
  - VENDEDOR → 403; sin sesión → 401
  - Auditoría `GUARDAR_CONFIG_IA` presente en `AuditLog`
- ✅ `bun run build` de producción: exitoso.
- La config de prueba se eliminó de la BD local al terminar.

## Notas para Railway (despliegue de F1)

1. Añadir variable `AI_ENC_KEY` (generar con `openssl rand -hex 32`).
   **Guardarla bien:** si se pierde, la API Key guardada no se podrá
   descifrar y habrá que re-introducirla.
2. Aplicar migraciones por la conexión **directa** (UNPOOLED):
   `DATABASE_URL=<...UNPOOLED_URL...> bunx prisma migrate deploy`
   (primera vez: `migrate resolve --applied 0_init` antes, ver §BD).
3. El resto del despliegue no cambia (build/start idénticos).

## Qué sigue (F2)

Módulo «Inteligencia Artificial» en el shell (solo ADMIN, atajo Alt+8):
chat con conversaciones persistidas (`AiConversacion`/`AiMensaje`), chips de
acción (Reportes/Auditoría/Importar/Historial) y enrutador de intención.
