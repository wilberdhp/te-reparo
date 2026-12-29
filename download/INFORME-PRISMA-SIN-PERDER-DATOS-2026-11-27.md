# Informe — Modificar la estructura de tu PostgreSQL con Prisma sin perder los datos · 27/11/2026

**Tu situación:** la app Te Reparo corre en tu computadora contra un
PostgreSQL **local que ya tiene datos reales**, y quieres aplicar los
cambios de esquema de la nueva funcionalidad de imágenes (la tabla
`ImagenProducto`) **sin borrar por accidente todo lo que ya hay guardado**.

**Respuesta corta:** el riesgo de perder datos en Prisma no viene de añadir
tablas o columnas, sino de tres situaciones concretas: aceptar un *reset*
que Prisma ofrece cuando detecta *drift*, aplicar un cambio destructivo
(borrar/renombrar columnas) con `--accept-data-loss`, o renombrar campos en
`schema.prisma` (Prisma lo interpreta como borrar + crear). Con una copia
de seguridad previa, cambios **aditivos** y revisando el SQL antes de
aplicarlo, no se pierde nada. Abajo está el procedimiento completo, paso a
paso, para tu caso.

---

## 1. La regla número 1: copia de seguridad ANTES de tocar el esquema

Ningún comando de Prisma es tan importante como esto. Siempre haz la copia
**antes** de cambiar `schema.prisma` o ejecutar cualquier comando de
migración. Con `pg_dump` (viene con PostgreSQL):

```bash
# Crear la copia (ajusta host/usuario/BD según tu DATABASE_URL)
pg_dump -h localhost -U tereparo -d tereparo -F c -f copia-tereparo-2026-11-27.dump

# Si tu usuario tiene contraseña y no te la pide sola:
# (Linux/macOS)   PGPASSWORD="tuclave" pg_dump -h localhost -U tereparo -d tereparo -F c -f copia.dump
# (PowerShell)    $env:PGPASSWORD="tuclave"; pg_dump -h localhost -U tereparo -d tereparo -F c -f copia.dump
```

**Verifica que la copia sirve** (un backup no probado no es un backup):
restáurala en una base de datos nueva y mira que estén los datos:

```bash
createdb -h localhost -U tereparo tereparo_prueba
pg_restore -h localhost -U tereparo -d tereparo_prueba copia-tereparo-2026-11-27.dump
# revisa: psql -h localhost -U tereparo -d tereparo_prueba -c "SELECT COUNT(*) FROM \"Producto\";"
# y cuando termines: dropdb -h localhost -U tereparo tereparo_prueba
```

Si algo sale mal con las migraciones, restauras con `pg_restore` y quedas
exactamente como estabas. Con esto solo, ya no puedes "perderlo todo por
error".

## 2. Dónde está el peligro real (y por qué)

Según la documentación oficial de Prisma
([Limitations and known issues](https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/limitations-and-known-issues)),
Prisma te propone **reiniciar la base de datos** (drop + recreate = **se
borran todos los datos**) en dos momentos:

1. Cuando ejecutas `prisma migrate reset` explícitamente.
2. Cuando ejecutas `prisma migrate dev` y detecta **drift**: el esquema real
   de la base de datos no coincide con el historial de migraciones que
   Prisma tiene registrado.

El *drift* es exactamente tu caso si hasta ahora usaste **`db push`**
(tu script `db:push`): ese comando sincroniza el esquema **sin crear
historial de migraciones**. La primera vez que corras `prisma migrate dev`
sobre esa base, Prisma no encuentra historial, concluye que la BD "está
desviada" y ofrece resetearla. **Si ves ese aviso con una BD que tiene
datos: no aceptes (Ctrl+C / responder "N").** Los datos no se pierden por
el aviso; se pierden por aceptarlo.

Dos detalles extra que engañan a muchos:

- Después de un reset, `prisma migrate reset` **vuelve a correr el seed**
  (tu script `db:seed`). La app "funciona" y muestra productos de demo: eso
  NO significa que tus datos reales sobrevivieron. No sobrevivieron nada.
- Tu script `db:push` lleva `--accept-data-loss`. Ese flag no borra nada por
  sí solo: lo que hace es **saltarse la confirmación** con la que Prisma te
  avisa cuando un cambio es destructivo. Es cómodo, pero elimina tu última
  barrera de aviso. Recomendación: cuando vayas a tocar el esquema, ejecuta
  `bunx prisma db push` **sin** el flag, para que Prisma te pare y avise si
  algo va a destruir datos.

## 3. ¿Qué flujo estás usando? (decídelo antes de continuar)

Desde la raíz del proyecto, mira si existe la carpeta `prisma/migrations/`
con carpetas numeradas dentro (p. ej. `20261127..._init/`), o consulta
directamente la base de datos:

```sql
-- dentro de psql (psql -h localhost -U tereparo -d tereparo)
SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at;
```

- **Si la tabla `_prisma_migrations` no existe** (típico de quien siempre
  usó `db push`): estás sin historial. Ve por el **camino A** (el más
  simple) o, si quieres empezar a llevar historial de migraciones, por el
  **camino B con baseline**.
- **Si sí existe** y coincide con tu carpeta `prisma/migrations`: usa el
  **camino C** (migraciones normales con revisión previa).

Tu cambio concreto (añadir la tabla `ImagenProducto`) es **aditivo**: solo
crea una tabla nueva con su llave foránea a `Producto`. No toca ninguna
tabla ni fila existente. Los tres caminos lo aplican sin riesgo si sigues
los pasos.

## 4. Camino A — `db push` (el más simple, recomendado para ti ahora)

`prisma db push` compara tu `schema.prisma` con la base real y aplica
**solo la diferencia**. Para cambios aditivos (tabla nueva, columna nueva,
índice nuevo) es seguro: no borra filas ni tablas existentes. Prisma solo
te pide confirmación cuando detecta que el cambio **podría destruir datos**.

Pasos:

1. **Copia de seguridad** (sección 1).
2. Edita `prisma/schema.prisma` y añade el modelo de la feature de
   imágenes (es aditivo; el campo `imagenes ImagenProducto[]` dentro del
   modelo `Producto` no crea ninguna columna nueva, solo declara la
   relación del lado de Prisma):

   ```prisma
   model ImagenProducto {
     id         String   @id @default(cuid())
     productoId String
     url        String
     orden      Int      @default(0)
     createdAt  DateTime @default(now())

     producto Producto @relation(fields: [productoId], references: [id], onDelete: Cascade)

     @@index([productoId])
   }
   ```

3. Aplica **sin** el flag peligroso, para que te avise si algo no cuadra:

   ```bash
   bunx prisma db push
   ```

4. Verifica: la terminal debe decir algo como "Your database is now in
   sync with your schema", y en psql,
   `SELECT COUNT(*) FROM "ImagenProducto";` debe devolver `0` (tabla vacía,
   recién creada). Comprueba que tus datos siguen:
   `SELECT COUNT(*) FROM "Producto";` y `SELECT COUNT(*) FROM "Venta";`
   deben devolver los mismos números que antes.

**Cuándo NO es suficiente `db push`:** si algún día necesitas que el mismo
cambio se aplique en producción de forma reproducible y auditable, o
trabajas con más personas. Para eso están las migraciones (caminos B y C).

## 5. Camino B — empezar con migraciones sobre una BD que ya tiene datos (baseline)

Si prefieres llevar historial de migraciones a partir de ahora, primero
hay que **baselinear**: decirle a Prisma "la base ya está así, tómalo como
punto de partida", sin generar SQL que la vuelva a crear. El orden de los
pasos es importante: **el baseline se hace con el esquema ACTUAL (el que
coincide con tu base de hoy), ANTES de añadir nada nuevo**.

1. **Copia de seguridad** (sección 1). (Sí, otra vez. Es la última vez que lo digo, pero hazlo.)
2. Con `schema.prisma` **tal como está ahora** (sin el modelo nuevo),
   genera el SQL del estado actual y regístralo como migración "ya
   aplicada":

   ```bash
   mkdir -p prisma/migrations/0_init
   bunx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/0_init/migration.sql
   bunx prisma migrate resolve --applied 0_init
   ```

   (En versiones recientes del CLI, `--to-schema-datamodel` también se
   acepta como `--to-schema prisma/schema.prisma`.)

   Con esto Prisma da por buena la base actual **sin tocarla**: no ejecuta
   ese SQL, solo lo anota en `_prisma_migrations`. Puedes confirmar con
   `bunx prisma migrate status` → debe decir que está sincronizada.

3. **Ahora sí**, añade el modelo `ImagenProducto` a `schema.prisma` y crea
   la migración **en modo solo-generar**:

   ```bash
   bunx prisma migrate dev --name imagenes_producto --create-only
   ```

4. **Revisa el SQL generado** en
   `prisma/migrations/<fecha>_imagenes_producto/migration.sql`. Debe verse
   como `CREATE TABLE "ImagenProducto" (...)`, `CREATE INDEX` y
   `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY`. **Si aparece algún
   `DROP TABLE`, `DROP COLUMN` o `TRUNCATE`: algo salió mal (normalmente un
   nombre cambiado a dedo); no lo apliques y revisa el paso anterior.**

5. Aplica:

   ```bash
   bunx prisma migrate dev
   ```

   (Sin `--name`: aplica las migraciones pendientes, en este caso la que
   acabas de revisar.)

6. Verifica datos como en el paso 4 del camino A.

A partir de aquí, cada cambio futuro sigue el mismo ciclo:
editar schema → `migrate dev --create-only` → **revisar el SQL** →
`migrate dev`. Y en producción, **siempre** `prisma migrate deploy` (aplica
solo las pendientes, nunca pregunta por resets): `migrate dev` y
`migrate reset` son comandos de desarrollo y no deben ejecutarse contra la
base de datos de producción.

**Nota de permisos:** `migrate dev` necesita crear una base temporal
("shadow database") para comparar esquemas. Si tu usuario de Postgres no
tiene permiso `CREATEDB`, fallará con un error de shadow database. Se
resuelve dándole el permiso (`ALTER USER tereparo CREATEDB;` desde un
superusuario) — es un ajuste de tu usuario, no de tu base de datos.

## 6. Camino C — si ya tienes carpeta `prisma/migrations` con historial

Entonces el flujo es el del paso 3–6 del camino B: edita el schema,
`bunx prisma migrate dev --name <cambio> --create-only`, revisa el SQL y
aplica con `bunx prisma migrate dev`. Si `migrate dev` te ofrece
**resetear** la base (drift: alguien aplicó SQL a mano o usó `db push` en
algún momento), no aceptes; recupera la sincronización registrando las
diferencias como migración o restaurando desde tu copia, y desconfía de
cualquier camino que empiece con "We need to reset".

## 7. Qué cambios son seguros y cuáles destructivos

| Cambio en `schema.prisma` | Riesgo para los datos |
|---|---|
| Crear un modelo nuevo (tabla nueva) | **Ninguno** — es tu caso con `ImagenProducto` |
| Añadir campo/columna **nullable** o con `@default(...)` | **Ninguno** — las filas existentes quedan con `NULL`/valor por defecto |
| Añadir índice o relación con FK hacia tabla existente | **Ninguno** (la FK exige que los valores existentes coincidan con ids reales) |
| Añadir campo **obligatorio sin default** a tabla con filas | Falla o fuerza valores: exige valor para filas existentes |
| Hacer obligatorio (`?` fuera) un campo que tiene `NULL` | Falla; hay que llenar los `NULL` antes |
| **Renombrar** un `@id @default(cuid())` modelo o campo | **PÉRDIDA**: Prisma no detecta renombres; lo trata como borrar columna vieja + crear nueva vacía |
| Borrar un modelo o campo | **PÉRDIDA**: `DROP TABLE` / `DROP COLUMN` |
| Cambiar el tipo de una columna a uno incompatible | Puede requerir recrear la columna (con o sin cast) |

**Reglas para renombrar sin perder datos:** mantén el nombre real de la
columna/base con `@map` (el campo se llama distinto en Prisma pero la
columna en Postgres sigue igual), o bien, con migraciones, edita a mano el
`migration.sql` generado cambiando el `DROP COLUMN` + `ADD COLUMN` por un
`ALTER TABLE "Producto" RENAME COLUMN "nombre_viejo" TO "nombre_nuevo";`.

## 8. Checklist final (pégala junto al monitor)

1. ☐ `pg_dump` hecho y **restaurado en una BD de prueba** para verificarlo.
2. ☐ Sé qué flujo uso (¿`_prisma_migrations` existe?) y por qué.
3. ☐ El cambio en `schema.prisma` es aditivo (tabla/columna/índice nuevos).
4. ☐ Si uso migraciones: SQL revisado línea a línea — cero `DROP`/`TRUNCATE`
   inesperados (`--create-only` existe para esto).
5. ☐ `db push` ejecutado **sin** `--accept-data-loss`.
6. ☐ Ningún prompt de "reset" aceptado. Reset = borrar la base. Ctrl+C y
   revisar.
7. ☐ Después de aplicar: `SELECT COUNT(*)` en las tablas grandes para
   confirmar que los números siguen igual.

## 9. Fuentes consultadas

- Documentación oficial de Prisma — *Limitations and known issues*
  (cuándo propone reset y que implica pérdida de datos):
  https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/limitations-and-known-issues
- Pasos verificados del baseline (`migrate diff --from-empty` →
  `migration.sql` → `migrate resolve --applied`):
  https://chinloongtan.com/blog/prisma-baseline-migration
  y la discusión oficial de Prisma con la misma sintaxis:
  https://github.com/prisma/orm/discussions/19185
- Casos reales del aviso de drift/reset y cómo evitarlos:
  https://github.com/prisma/orm/issues/8079 y
  https://github.com/prisma/orm/discussions/25982

*Informe generado el 27/11/2026 para el proyecto Te Reparo (PostgreSQL
local). Los comandos usan `bunx`; si trabajas con npm, sustitúyelo por
`npx`.*
