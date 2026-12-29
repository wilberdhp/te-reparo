# Informe — Migraciones Prisma sobre PostgreSQL en Railway sin perder los datos · 27/11/2026

**Tu situación:** la app Te Reparo ya está desplegada en Railway con un
PostgreSQL que **tiene datos reales**, y quieres aplicar los cambios de
esquema de la funcionalidad de imágenes (la tabla `ImagenProducto`) en esa
base sin borrar nada por accidente, igual que planeas hacer en local.

**Respuesta corta:** el proceso es el mismo que en local, pero cambia la
mentalidad y los comandos. En Railway, a la base de datos solo le llega
**`prisma migrate deploy`** — nunca `migrate dev`, nunca `migrate reset`,
nunca `db push`. El SQL se genera, revisa y prueba **en tu local** primero,
se guarda en Git, y a Railway llega ya verificado. Además hay dos
particularidades de Railway que debes conocer: las migraciones deben ir por
la **conexión directa (unpooled)**, no por la conexión agrupada (PgBouncer)
que usa tu app, y **no debes depender de los backups del plan**: haz tu
propio `pg_dump` antes de cada cambio.

---

## 1. Qué cambia respecto a tu base local (la mentalidad)

Tu Postgres local es un entorno de desarrollo: si rompes algo, restauras y
listo. La base de Railway es **producción**: tiene los datos de usuarios
reales, cada despliegue reinicia la app, y un comando equivocado se ejecuta
igual de rápido. Concretamente:

- `prisma migrate dev` y `prisma migrate reset` son comandos de
  **desarrollo**: la documentación de Prisma avisa que un reset **borra y
  recrea la base (pérdida total de datos)** y que `migrate dev` puede
  proponerlo al detectar *drift*. En local tienes el aviso y el Ctrl+C; en
  producción la costumbre de aceptar prompts sin leerlos es justo lo que
  borra bases.
- `prisma db push` sobre la base de Railway sincroniza el esquema **sin
  dejar historial**, y además se salta tu última barrera si llevas
  `--accept-data-loss`. Crea *drift* para el futuro: cuando quieras usar
  migraciones de verdad, la detección de desviación volverá a proponer un
  reset.
- `prisma migrate deploy` es el único comando diseñado para producción:
  **aplica solo las migraciones pendientes, nunca pregunta por resets, no
  ejecuta el seed** y si una migración falla, se detiene sin aplicar el
  resto. No borra datos por sí mismo.

La regla que resume todo el informe: **a Railway solo llega SQL que ya
revisaste y probaste en local.**

## 2. Entender tus conexiones en Railway (clave para no fallar)

Abre tu proyecto en Railway → servicio de PostgreSQL → pestaña **Variables**
ahí verás (según tu configuración) estas cadenas:

| Variable | A dónde apunta | Para qué usarla |
|---|---|---|
| `DATABASE_URL` | PgBouncer, red privada de Railway | Las consultas normales de la app (desde dentro de Railway) |
| `DATABASE_PUBLIC_URL` | PgBouncer, vía proxy TCP público | Conectarte **desde fuera** de Railway (tu máquina) por la vía agrupada |
| `DATABASE_UNPOOLED_URL` | PostgreSQL directo, red privada | **Migraciones** y operaciones que necesitan conexión dedicada (desde dentro de Railway) |
| `DATABASE_PUBLIC_UNPOOLED_URL` | PostgreSQL directo, vía proxy TCP público | **Migraciones y `pg_dump` desde tu máquina** |

Tres puntos importantes, verificados en la documentación de Railway y de
Prisma:

1. **Las migraciones van por la conexión directa (`UNPOOLED`)**. La
   documentación de Railway lo dice explícitamente: las herramientas de
   migración suelen abrir una transacción que abarca toda la ejecución y
   necesitan una conexión dedicada, algo que PgBouncer (modo transacción)
   no garantiza. La documentación de Prisma añade el síntoma típico: correr
   migraciones a través de PgBouncer falla con el error
   `prepared statement "s0" already exists`.
2. Railway **reencamina automáticamente** los servicios de tu proyecto que
   referencian las variables del Postgres hacia PgBouncer. Es decir: tu app
   puede estar ya pasando por el pooler sin que lo hayas configurado tú.
3. Si en tus variables **no existe** ninguna variante `UNPOOLED` ni de
   pooling, tu Postgres no tiene PgBouncer delante: entonces
   `DATABASE_URL` ya es directa y sirve para todo (app y migraciones).
   Simplifica el informe: úsala en todos los pasos.

Para que tu máquina pueda conectarse (backup o migración manual) necesitas
el **acceso público** de la base: en el servicio Postgres →
Configuración/Networking → **Public access**, lo que crea el proxy TCP y
las variables `..._PUBLIC_...`. El puerto de esa URL no es el 5432 típico:
usa siempre la URL completa tal cual aparece en las variables, y ten en
cuenta que el tráfico por el proxy público genera un pequeño costo de
egreso de red en Railway.

## 3. Paso 0 — Copia de seguridad propia (antes de tocar nada)

Aunque Railway tenga función de backups, **no dependas de ella para esto**:
crea tu propio respaldo lógico con `pg_dump` desde tu máquina, con la URL
pública directa:

```bash
# Con la URL pública UNPOOLED (o DATABASE_PUBLIC_URL si no hay pooling),
# tal cual sale de la pestaña Variables:
pg_dump "postgres://USUARIO:PASSWORD@HOST:PUERTO/BASE" -F c -f copia-railway-2026-11-27.dump
```

Verifícala restaurándola en tu Postgres **local** (un backup no probado no
es un backup):

```bash
createdb -h localhost -U tereparo tereparo_verificacion
pg_restore -d "postgres://tereparo@localhost:5432/tereparo_verificacion" copia-railway-2026-11-27.dump
psql -d "postgres://tereparo@localhost:5432/tereparo_verificacion" -c 'SELECT COUNT(*) FROM "Producto";'
psql -d "postgres://tereparo@localhost:5432/tereparo_verificacion" -c 'SELECT COUNT(*) FROM "Venta";'
# cuando confirmes que los conteos cuadran:
dropdb -h localhost -U tereparo tereparo_verificacion
```

Guarda ese `.dump` bien (además del portátil, cópialo a un disco o nube
personal). Si una migración sale mal, puedes restaurar la base de Railway
desde tu máquina con `pg_restore` contra la URL pública — o al menos
extraer los datos y reconstruir.

**Sobre los backups de Railway:** la plataforma tiene una función nativa de
Backups (su documentación la recomienda para producción, y los clústeres de
alta disponibilidad incluyen respaldos con recuperación en un punto
determinado). La disponibilidad y cadencia dependen del plan y la
configuración — revísalo en la pestaña de Backups de tu servicio de
Postgres en el panel. Como referencia adicional antes de migrar: si tu plan
incluye la función, dispara una copia manual desde el panel también. El
`pg_dump` tuyo sigue siendo la red de seguridad principal porque lo
controlas tú, lo verificas tú y no depende de ningún plan.

## 4. Configurar Prisma para las dos vías (app agrupada, CLI directo)

El motor de migraciones de Prisma usa **una única conexión directa**: no
soporta conexiones agrupadas. Si tu app corre por PgBouncer, lo correcto es
darle a Prisma **dos URLs**: la agrupada para el cliente (la app) y la
directa para el CLI (migraciones). En Prisma v5/v6 (lo habitual) se hace
con `directUrl` en el bloque `datasource` de `schema.prisma`:

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")   // agrupada (PgBouncer) — la usa la app
  directUrl = env("DIRECT_URL")     // directa — la usa el CLI (migrate, db pull…)
}
```

Y en el servicio de tu **app** en Railway, define las dos variables
referenciando el servicio de base de datos (pestaña Variables del servicio
de la app → New Variable → entrada Raw):

```text
DATABASE_URL=${{Postgres.DATABASE_URL}}
DIRECT_URL=${{Postgres.DATABASE_UNPOOLED_URL}}
```

Con esto, `prisma migrate deploy` toma `DIRECT_URL` automáticamente y va
por la vía directa, mientras la app sigue por el pooler. (Si usas Prisma
v7, el mecanismo equivalente es `prisma.config.ts` con
`datasource: { url: env("DIRECT_URL") }` — mismo concepto, otro archivo.)

Notas prácticas:

- El parámetro `?pgbouncer=true` en la URL agrupada **solo se recomienda si
  el PgBouncer es anterior a 1.21.0** (la documentación de Prisma lo
  aclara). Si la app te lanza `prepared statement "s0" already exists` en
  runtime, añádelo a la URL agrupada; si no ves ese error, no lo pongas.
- En tu **local** nada de esto aplica (no hay pooler): tu `.env` local
  sigue apuntando a tu Postgres local en ambos casos.
- `migrate deploy` (a diferencia de `migrate dev` y `db push`) sí funciona
  bien en despliegues: no abre sesiones largas ni interactivas.

## 5. Paso 1 — Baseline de la base de Railway (si hasta ahora usaste db push)

Si los cambios de esquema hasta hoy los aplicaste con `db push` (tu caso),
la base de Railway **no tiene historial de migraciones**: `_prisma_migrations`
no existe ahí. El baseline registra el estado actual como punto de partida
sin tocar los datos. El **orden importa**: el baseline se hace con el
esquema que coincide con la base **tal como está hoy** (aún SIN la tabla
nueva).

Desde la raíz de tu proyecto, con `schema.prisma` en su estado actual:

```bash
# 1. Generar el SQL del estado actual (esto NO toca ninguna base de datos):
mkdir -p prisma/migrations/0_init
bunx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/0_init/migration.sql

# 2. Registrarlo como "ya aplicado" en la base de Railway
#    (aquí sí se conecta: usa la URL pública directa, tal cual de Variables):
DATABASE_URL="postgres://USUARIO:PASSWORD@HOST:PUERTO/BASE" \
  bunx prisma migrate resolve --applied 0_init

# 3. Comprobar que quedó sincronizada:
DATABASE_URL="postgres://USUARIO:PASSWORD@HOST:PUERTO/BASE" \
  bunx prisma migrate status
```

Con `migrate resolve --applied`, Prisma **anota** la migración 0_init en
`_prisma_migrations` **sin ejecutar ese SQL**: tu base no se toca, tus
datos quedan intactos, y a partir de ahora Prisma sabe cuál es el punto de
partida. Haz lo mismo en tu base **local** (ahí la URL es la de siempre) y
quedan ambas sincronizadas con el mismo historial. Guarda la carpeta
`prisma/migrations/` en Git: el historial de migraciones es parte del
código.

**Caso especial:** si tu base local ya tiene la tabla `ImagenProducto`
aplicada con `db push` pero la de Railway no, el baseline debe reflejar el
esquema **anterior** (sin la tabla) en ambas, y después, al aplicar la
migración nueva en local, marcarla como aplicada a mano
(`bunx prisma migrate resolve --applied <nombre>` en local, porque la tabla
ya existe ahí), mientras Railway sí la ejecuta de verdad. Lo normal,
prefiriendo lo simple: haz el baseline **antes** de aplicar la feature en
cualquier lado.

## 6. Paso 2 — Crear, revisar y probar la migración (todo en local)

Este paso ocurre íntegramente contra tu Postgres local, como en el informe
anterior:

1. **Copia de seguridad** (local y de Railway: sección 3).
2. Añade el modelo `ImagenProducto` a `schema.prisma` (tabla nueva con FK a
   `Producto` y `@@index([productoId])` — cambio puramente aditivo).
3. Genera la migración **sin aplicarla**:

   ```bash
   bunx prisma migrate dev --name imagenes_producto --create-only
   ```

4. **Revisa** `prisma/migrations/<fecha>_imagenes_producto/migration.sql`:
   debe contener `CREATE TABLE "ImagenProducto"`, `CREATE INDEX` y el
   `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY`. Si aparece algún
   `DROP TABLE`, `DROP COLUMN` o `TRUNCATE`: algo no cuadra; no lo apliques.
5. Aplícala y pruébala en local:

   ```bash
   bunx prisma migrate dev
   ```

6. Prueba la funcionalidad de imágenes completa en local (subir, ver,
   reordenar, borrar). Solo cuando funcione: **commit y push** del schema y
   de la carpeta de migraciones.

## 7. Paso 3 — Aplicar en Railway con `migrate deploy`

Tres formas; la primera es la que conviene adoptar como rutina:

**A. En el comando de arranque del servicio (recomendada).** Haz que cada
despliegue aplique las migraciones pendientes antes de levantar la app.
En el servicio de la app → Settings → Custom Start Command (o tu script de
start / Dockerfile):

```bash
bunx prisma migrate deploy && bun run start
```

Con `DIRECT_URL` ya configurada (sección 4), `migrate deploy` va por la
conexión directa sin que hagas nada más. `migrate deploy` es **idempotente**:
si no hay migraciones pendientes no hace nada, así que dejarlo fijo en el
arranque es seguro. Nota: cada despliegue reinicia el servicio (unos
segundos de pausa); si ya tienes usuarios activos, aplica el cambio en una
hora de poco tráfico.

**B. Manual desde tu máquina (para esta primera vez, si prefieres no tocar
el start command):**

```bash
DATABASE_URL="postgres://USUARIO:PASSWORD@HOST:PUERTO/BASE" \
  bunx prisma migrate deploy
```

(usando siempre la URL pública **directa/unpooled**). También sirve para
comprobar el estado: el mismo comando con `migrate status`.

**C. Dentro de Railway por SSH**, si tienes SSH habilitado en el servicio
(`railway ssh` desde la CLI de Railway): útil para emergencias, no como
rutina.

Después de aplicar, verifica desde tu máquina:

```bash
psql "postgres://USUARIO:PASSWORD@HOST:PUERTO/BASE" -c 'SELECT COUNT(*) FROM "ImagenProducto";'   # debe dar 0 (tabla nueva, vacía)
psql "postgres://USUARIO:PASSWORD@HOST:PUERTO/BASE" -c 'SELECT COUNT(*) FROM "Producto";'        # mismo número que antes = datos intactos
```

El conteo de `Producto` antes y después es tu prueba objetiva de que la
migración no tocó los datos existentes.

## 8. Qué NO hacer nunca contra la base de Railway

| Prohibido | Por qué |
|---|---|
| `prisma migrate dev` | Es interactivo y de desarrollo; al detectar drift puede proponer reset (borrar todo). Nunca contra producción |
| `prisma migrate reset` | Borra y recrea la base, y encima corre el seed: parecerá que "funciona" pero los datos reales no existen |
| `prisma db push` (con o sin `--accept-data-loss`) | Aplica esquema sin historial → drift futuro; el flag además se salta los avisos destructivos |
| Migraciones por la URL agrupada (PgBouncer) | Fallan con `prepared statement "s0" already exists`; usar la directa |
| Borrar o editar migraciones ya aplicadas | El historial deja de coincidir con la base → drift → prompts de reset |
| Migrar sin backup y sin haber probado en local | Te quita las dos únicas redes de seguridad |

## 9. Resumen del flujo completo (local → Railway)

1. ☐ `pg_dump` de la base de Railway (URL pública directa) + verificación
   restaurando en local.
2. ☐ Backup de la base local también.
3. ☐ Baseline de ambas bases con el esquema actual (`migrate diff
   --from-empty` → `migrate resolve --applied 0_init`), si nunca usaste
   migraciones.
4. ☐ Configurar `DIRECT_URL` (directa) frente a `DATABASE_URL` (agrupada)
   en el servicio de la app en Railway.
5. ☐ Cambio aditivo en `schema.prisma` → `migrate dev --create-only` en
   local → **revisar el SQL** → aplicar en local → probar la feature.
6. ☐ Commit de migraciones + push → despliegue en Railway con
   `prisma migrate deploy` en el arranque (o manual por URL pública
   directa).
7. ☐ Verificación posterior: `migrate status` sincronizado y conteos de
   tablas existentes idénticos a antes.
8. ☐ En cada cambio futuro: vuelta al paso 1. El ciclo es siempre el mismo.

## 10. Fuentes consultadas

- Documentación de Railway — *PostgreSQL Connection Pooling (PgBouncer)*:
  variables agrupadas/directas y la recomendación de usar la conexión
  directa para migraciones:
  https://docs.railway.com/databases/postgresql-pgbouncer
- Documentación de Railway — *PostgreSQL*: variables de conexión, acceso
  público vía proxy TCP, backups nativos recomendados y recuperación en
  clústeres HA:
  https://docs.railway.com/databases/postgresql
- Documentación de Prisma — *Prisma Client with PgBouncer*: por qué el CLI
  necesita conexión directa, el error `prepared statement "s0" already
  exists`, `directUrl` y el parámetro `pgbouncer=true` (solo para PgBouncer
  < 1.21.0):
  https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/databases-connections/pgbouncer
- Documentación de Prisma — *Limitations and known issues* (cuándo un reset
  borra datos):
  https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/limitations-and-known-issues

*Informe generado el 27/11/2026 para el proyecto Te Reparo (PostgreSQL en
Railway). Los comandos usan `bunx`; con npm, sustitúyelo por `npx`.
Complementa al informe local del mismo día
(`INFORME-PRISMA-SIN-PERDER-DATOS-2026-11-27.md`).*
