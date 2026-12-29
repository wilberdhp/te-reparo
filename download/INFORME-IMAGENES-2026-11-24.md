# Informe — Imágenes de los productos · 24/11/2026

Funcionalidad agregada a Te Reparo para ver, subir y guardar imágenes de los
productos, según lo pedido:

- Las imágenes **no se cargan** con el listado de productos del POS ni del
  inventario: cada producto tiene un **botón que al hacer click muestra sus
  imágenes** en un modal (solo en ese momento se piden al servidor).
- El **formulario de producto** tiene un campo para agregar imágenes (varias
  por producto, hasta 10, con miniaturas y botón de quitar).
- Nueva tabla **`ImagenProducto`** en PostgreSQL: cada URL de imagen queda
  asociada al **id del producto** (un producto puede tener varias).
- Servicio **Nest.js** que se conecta con **Cloudinary**: recibe la imagen,
  la sube y **devuelve la URL**, que es la que se guarda en la base de datos.

---

## 1. Base de datos: tabla ImagenProducto

**Archivo:** `prisma/schema.prisma` (modificado) · aplicar con `bun run db:push`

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

- **Cada fila es una imagen**: `url` (la que devuelve Cloudinary) +
  `productoId` (a qué producto pertenece). Un producto con 3 imágenes tiene
  3 filas.
- `orden` mantiene el orden en que se subieron (la primera es la portada).
- `onDelete: Cascade`: si se elimina un producto, se borran sus imágenes.
- El campo `imagenes ImagenProducto[]` se agregó al modelo `Producto`.

**Cómo se aplica:** `bun run db:push` crea la tabla nueva. Es un cambio
**aditivo** (CREATE TABLE): no modifica ni borra ninguna tabla o dato
existente. Aplicado y verificado en la BD local: la tabla existe con sus
columnas (`id`, `productoId`, `url`, `orden`, `createdAt`).

---

## 2. Servicio de imágenes (Nest.js + Cloudinary)

**Carpeta nueva:** `servicio-imagenes/` (aplicación Nest.js independiente)

| Archivo | Qué hace |
| --- | --- |
| `src/main.ts` | Arranca Nest en el puerto 4000 con CORS (el formulario de la app lo llama desde el navegador) |
| `src/app.module.ts` | Módulo raíz |
| `src/imagenes/imagenes.controller.ts` | Endpoints: `POST /imagenes` (subir), `GET /imagenes/archivos/:nombre` (modo local), `DELETE` del archivo local |
| `src/imagenes/imagenes.service.ts` | Se conecta con **Cloudinary** (SDK `cloudinary` v2, carpeta `te-reparo/productos`) y devuelve `{ url, proveedor }` |
| `package.json` / `tsconfig.json` | Dependencias (`@nestjs/*`, `cloudinary`, `multer`) y configuración TypeScript (typecheck sin errores) |
| `.env.example` | Variables de entorno documentadas |

**Cómo funciona la subida:**

1. El formulario manda la imagen con `multipart/form-data` (campo `archivo`)
   a `POST http://localhost:4000/imagenes`.
2. El servicio la valida (solo imágenes, máximo **5 MB**, formatos
   jpg/png/webp/gif/avif) y la sube a Cloudinary con `upload_stream`.
3. Cloudinary responde con la URL definitiva (`secure_url`) y el servicio la
   devuelve: `{ "url": "https://res.cloudinary.com/...", "proveedor": "cloudinary" }`.
4. Esa URL es la que la app guarda en la tabla `ImagenProducto`.

**Modo local (sin credenciales):** si `CLOUDINARY_CLOUD_NAME`,
`CLOUDINARY_API_KEY` y `CLOUDINARY_API_SECRET` no están definidas, el
servicio guarda el archivo en su carpeta `archivos/` y lo sirve él mismo en
`GET /imagenes/archivos/:nombre`. Así toda la funcionalidad se puede probar
y usar **sin cuenta de Cloudinary**; con las credenciales puestas usa
Cloudinary automáticamente. En las pruebas de hoy funcionó en modo local.

**Ejecutar:** `cd servicio-imagenes && bun install && bun run start`
(arranca en el puerto 4000).

---

## 3. Cambios en la aplicación (Next.js)

### API

| Archivo | Cambio |
| --- | --- |
| `src/app/api/productos/imagenes/route.ts` (nuevo) | `GET /api/productos/imagenes?productoId=` — devuelve las URLs de las imágenes de un producto. Se llama **solo al abrir el modal** (verifica sesión y taller del producto). |
| `src/app/api/productos/route.ts` (modificado) | `POST` (crear producto): guarda las imágenes recibidas. `PATCH` (editar): si el cuerpo trae `imagenesUrls`, sincroniza la tabla — borra las que ya no están y crea las nuevas con su orden, en la misma transacción que el producto. Un `PATCH` que no trae el campo (p. ej. solo cambia `activo`) no toca las imágenes. |
| `src/lib/validaciones.ts` (modificado) | `productoSchema` acepta `imagenesUrls`: lista de URLs http/https, máximo 10 por producto, validadas con Zod. |

### Frontend

| Archivo | Cambio |
| --- | --- |
| `src/components/te-reparo/modal-imagenes-producto.tsx` (nuevo) | Modal reutilizable «Imágenes · {producto}»: al abrirse pide las URLs al servidor y las muestra en cuadrícula (toque una para verla en grande). Si no tiene: «Sin imágenes. Puede agregarlas en Inventario → Editar producto». |
| `src/components/te-reparo/modules/pos.tsx` (modificado) | Cada tarjeta de producto del POS tiene ahora un botón de imágenes (icono de imagen, esquina superior). La tarjeta en sí sigue agregando el producto al carrito; el botón solo abre el modal. **Las imágenes no se cargan con el catálogo.** |
| `src/components/te-reparo/modules/inventario.tsx` (modificado) | 1) Cada fila tiene un botón «Ver imágenes» (mismo modal, pide las imágenes al hacer click). 2) El formulario de crear/editar producto tiene el campo **«Imágenes del producto (hasta 10)»**: se eligen archivos, se suben al servicio Nest y aparecen como miniaturas con botón de quitar; al guardar, la lista completa queda sincronizada en la tabla. Al abrir la edición se cargan las imágenes existentes. |
| `src/lib/imagenes.ts` (nuevo) | Cliente del servicio: URL base (`NEXT_PUBLIC_SERVICIO_IMAGENES_URL`, por defecto `http://localhost:4000`) y `subirImagen(archivo)` → URL. |

**Protección de datos:** si al abrir la edición no se pudieran cargar las
imágenes existentes, el guardado **no las toca** (no manda el campo) — jamás
se borran imágenes por un fallo de red.

---

## 4. Pruebas realizadas (todo verificado hoy)

**Servicio Nest (curl):**
- `GET /imagenes` → `{"ok":true,"cloudinary":false}` (modo local).
- `POST /imagenes` con un PNG → `{"url":"http://localhost:4000/imagenes/archivos/...","proveedor":"local"}`.
- `GET` de esa URL → 200, `image/png`.
- `POST` con un .txt → rechazado: «No es una imagen: text/plain» (400).

**Aplicación (navegador, flujo completo):**
1. POS (taller La Caridad): botón «Ver imágenes de COVER IPHONE 14» → modal
   «Este producto todavía no tiene imágenes» (pedido al servidor solo al pulsar).
2. Inventario → Editar COVER IPHONE 14 → subir una imagen → miniatura con
   botón de quitar → **Guardar** → «Producto actualizado». La tabla quedó con
   1 fila: `REP000123 → url, orden 0`.
3. POS → mismo botón → modal con **1 imagen cargada** (`<img>` con
   `naturalWidth=320`: la imagen se renderizó de verdad, no un hueco).
4. Multi-imagen: editar de nuevo → apareció la miniatura existente → subir
   segunda → 2 miniaturas → **quitar la primera** → guardar → la tabla quedó
   con exactamente 1 fila: la segunda imagen, `orden 0` (sincronización de
   altas y bajas correcta).
5. Producto **nuevo** con imagen (ruta POST): «PRODUCTO PRUEBA IMAGENES» →
   creado con su fila `T827-000001 → url`.
6. POS (taller República): tocar la tarjeta de MICA GLASS IPHONE 15 PLUS →
   se agrega al carrito («Carrito 1 (1)») — el botón de imágenes no
   interfiere con la venta; su modal abre aparte.
7. **Limpieza:** se eliminaron el producto de prueba y las imágenes de prueba
   (quedó la tabla vacía y 1453 productos por taller, como antes).
8. `tsc --noEmit` sin errores en `src/` (la app) y en `servicio-imagenes/`.
   El log del dev server no registró ningún 500 durante las pruebas.

---

## 5. Cómo llevarlo a Railway (plan Hobby)

La app Next.js sigue igual; **el servicio de imágenes va en un servicio
nuevo de Railway**:

1. **Subir al repositorio** las carpetas/archivos de `download/imagenes/`
   respetando las rutas (y la carpeta `servicio-imagenes/` completa).
2. **Aplicar la tabla:** con la BD de producción corriendo,
   `bun run db:push` (crea `ImagenProducto`; no toca nada más).
3. **Crear el servicio Nest en Railway:** nuevo servicio desde el repo con
   root directory `servicio-imagenes`, comando de start
   `bun src/main.ts` (Railway detecta Bun; también sirve Node). Generate a
   domain y anótalo (p. ej. `https://te-reparo-imagenes.up.railway.app`).
4. **Variables del servicio de imágenes:**
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
     (Cloud Console → Dashboard → Account Details).
   - `URL_PUBLICA` = la URL pública del servicio en Railway (para que las
     URLs del modo local apunten bien si algún día se usa sin credenciales).
   - Con las tres credenciales de Cloudinary puestas, las imágenes se sirven
     desde el CDN de Cloudinary y el disco del servicio no se usa.
5. **Variables de la app Next.js:** añadir
   `NEXT_PUBLIC_SERVICIO_IMAGENES_URL` = la URL pública del servicio
   (paso 3) y volver a desplegar. En local es `http://localhost:4000`
   (ya está en `.env`).
6. Al desplegar por primera vez, **subir 1 imagen de prueba** desde
   Inventario → editar un producto → verificar el modal.

**Coste:** Cloudinary tiene tier gratuito (25 créditos/mes ≈ 25 GB de
almacenamiento y tráfico suficiente para el catálogo); con el plan Hobby de
Railway el servicio de imágenes cabe en el mismo plan (es un proceso muy
liviano).

---

## 6. Resumen de archivos

**Agregados:**

| Archivo | Descripción |
| --- | --- |
| `servicio-imagenes/` (carpeta completa) | Servicio Nest.js + Cloudinary: `package.json`, `tsconfig.json`, `.env.example`, `src/main.ts`, `src/app.module.ts`, `src/imagenes/imagenes.module.ts`, `src/imagenes/imagenes.controller.ts`, `src/imagenes/imagenes.service.ts` |
| `src/app/api/productos/imagenes/route.ts` | GET de imágenes de un producto (solo al abrir el modal) |
| `src/lib/imagenes.ts` | Cliente del servicio de imágenes (subir archivo → URL) |
| `src/components/te-reparo/modal-imagenes-producto.tsx` | Modal reutilizable para ver las imágenes |

**Modificados:**

| Archivo | Cambio |
| --- | --- |
| `prisma/schema.prisma` | Modelo `ImagenProducto` + relación `imagenes` en `Producto` |
| `src/app/api/productos/route.ts` | POST crea imágenes; PATCH sincroniza la lista completa |
| `src/lib/validaciones.ts` | `imagenesUrls` (máx. 10 URLs http/https) en `productoSchema` |
| `src/components/te-reparo/modules/pos.tsx` | Botón «ver imágenes» en cada tarjeta del catálogo |
| `src/components/te-reparo/modules/inventario.tsx` | Botón «ver imágenes» por fila + campo de imágenes en el formulario (subir, miniaturas, quitar) |
| `.env` (local) | `NEXT_PUBLIC_SERVICIO_IMAGENES_URL=http://localhost:4000` |

**Copias listas para llevar:** todo está en `download/imagenes/` con la
misima estructura del repo — copiar cada archivo a su ruta correspondiente,
y la carpeta `servicio-imagenes/` a la raíz del proyecto.
