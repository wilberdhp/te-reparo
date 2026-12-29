# Informe — Imágenes de productos con ImageKit.io · 27/11/2026

Cambio de arquitectura según lo pedido: **se elimina el servicio Nest.js** y
la subida y optimización de imágenes pasa a hacerse **directamente en
Next.js con ImageKit.io** (su SDK oficial `@imagekit/next`). La **compresión
la hace ImageKit**: la app ya no comprime nada; ImageKit genera la versión
WebP optimizada al vuelo cuando el navegador pide la imagen.

Qué se pidió y qué se hizo:

| Pedido | Estado |
|---|---|
| Usar el servicio de imagekit.io | ✓ SDK oficial integrado en Next.js |
| Subir imágenes | ✓ Directo desde el navegador, con firma del servidor |
| Comprimirlas a una resolución que pese menos pero se vea bien, como WebP | ✓ ImageKit las sirve como WebP con `?tr=…` (medido: −30 % a 1200 px, −85 % a 400 px) |
| Sin el servicio Nest.js | ✓ `servicio-imagenes/` eliminado por completo |

Documentación usada (leída y citada):

- https://imagekit.io/docs — procesamiento de medios en tiempo real vía URL.
- https://imagekit.io/docs/api-overview — autenticación con la clave privada.
- https://imagekit.io/docs/integration/nextjs — integración oficial con Next.js.
- README del SDK: https://github.com/imagekit-developer/imagekit-nodejs

---

## 1. Cómo funciona ahora (arquitectura)

```
Formulario (navegador)                    Servidor Next.js              ImageKit.io
────────────────────                      ──────────────                ───────────
1. elegir archivo ──────────────►  GET /api/upload-auth
                                   (exige sesión iniciada; firma con
                                    IMAGEKIT_PRIVATE_KEY, que NUNCA
                                    llega al navegador)
2. ◄──────────────── { token, expire, signature, publicKey }
3. upload(archivo, firma) ──────────────────────────────────────────►  API de subida
4. ◄─────────────────────────────────────────────────── { url, filePath }
5. url se guarda con el producto (POST /api/productos, tabla ImagenProducto)
6. <img src=url?tr=w-400,h-400,c-at_max,q-80,f-webp> ◄──────────────  CDN: WebP al vuelo
```

- **El archivo nunca pasa por el servidor de la app**: el navegador lo sube
  directo a ImageKit (paso 3). Del servidor solo sale la *firma*
  (HMAC-SHA1 de `token + expire`, generada con `getUploadAuthParams` de
  `@imagekit/next/server`), que caduca a los 30 minutos. Es el flujo
  recomendado por la documentación oficial de integración con Next.js.
- Solo usuarios **con sesión iniciada** pueden pedir una firma (401 en
  caso contrario), así nadie puede usar la cuenta de ImageKit del taller
  desde fuera de la app.
- Las imágenes van a la carpeta **`/te-reparo/productos`** de ImageKit, con
  `useUniqueFileName: true` (nunca se pisan entre sí).

**Archivos nuevos:**

| Archivo | Qué hace |
|---|---|
| `src/app/api/upload-auth/route.ts` | Firma la subida (`getUploadAuthParams`); exige sesión; 503 con mensaje claro si faltan las claves |
| `.env.example` | Plantilla de variables (antes solo existía dentro del servicio Nest) |

**Archivos reescritos/modificados:**

| Archivo | Cambio |
|---|---|
| `src/lib/imagenes.ts` | `subirImagen()` ahora firma + sube directo a ImageKit; nueva `urlOptimizada(url, ancho)`; ya no existe `SERVICIO_IMAGENES_URL` |
| `src/components/te-reparo/modal-imagenes-producto.tsx` | Miniaturas con `urlOptimizada(url, 400)`; el enlace «ver en grande» abre `urlOptimizada(url, 1200)` |
| `src/components/te-reparo/modules/inventario.tsx` | Vista previa del formulario con `urlOptimizada(url, 400)`; textos actualizados |
| `src/lib/validaciones.ts`, `src/app/api/productos/route.ts`, `prisma/schema.prisma`, `README.md` | Comentarios y tabla de variables actualizados a ImageKit |

**Eliminado:** `servicio-imagenes/` completo (el servicio Nest.js con las
estrategias Cloudinary/ImageKit/local de la iteración anterior, el puerto
4000 y su despliegue aparte). Dependencia agregada: `@imagekit/next@2.1.6`.

## 2. La compresión: la hace ImageKit (verificado)

La app guarda en la base de datos la **URL original** y cada vista pide el
tamaño que necesita añadiendo transformaciones a la URL:

```
?tr=w-<ancho>,h-<ancho>,c-at_max,q-80,f-webp
```

- `f-webp` → sirve la imagen como **WebP**
- `q-80` → **calidad 80** (impecable para fotos de producto)
- `c-at_max` → **encaja** en el tamaño pedido manteniendo la proporción y
  **sin agrandar** nunca la original (una foto de 800 px no se estira a 1200)
- Dos tamaños: **400 px** para miniaturas (modal y formulario) y **1200 px**
  para la vista grande.

Medido contra el CDN real de ImageKit (imagen de demo público
`ik.imagekit.io/demo/default-image.jpg`):

| Versión | Formato | Tamaño | Peso |
|---|---|---|---|
| Original | JPEG | 1000×1000 | 129 498 B |
| `tr=w-1200,h-1200,c-at_max,q-80,f-webp` | **WebP** | 1000×1000 (no se agranda) | 90 896 B (**−30 %**) |
| `tr=w-400,h-400,c-at_max,q-80,f-webp` | **WebP** | 400×400 | 19 608 B (**−85 %**) |

Una foto de móvil típica (JPEG de 3–5 MP) queda en WebP de ~100–300 KB a
1200 px: pesa mucho menos y se ve bien, exactamente lo pedido. Si mañana se
quiere otra resolución o calidad, se cambia una línea de `urlOptimizada()`
en `src/lib/imagenes.ts` — las URLs guardadas en la base de datos no
cambian, porque la original es la que se guarda.

## 3. Configuración (lo único que falta para subir imágenes reales)

Las claves de ImageKit **no estaban disponibles en este entorno**, así que
la app quedó lista y verificada, pero con las variables vacías (al intentar
subir aparece el mensaje «ImageKit no está configurado…» — probado). Pasos:

1. Crear la cuenta en **imagekit.io** (plan gratuito disponible; los
   límites exactos de almacenamiento/ancho de banda dependen del plan
   contratado).
2. Dashboard → **Developer options**: copiar la **Public Key** y la
   **Private Key** (el «URL endpoint», `https://ik.imagekit.io/<cuenta>`,
   no hace falta configurarlo: la URL completa ya la devuelve la subida).
3. Ponerlas en `.env`:
   ```bash
   IMAGEKIT_PUBLIC_KEY=public_xxxxxxxx
   IMAGEKIT_PRIVATE_KEY=private_xxxxxxxx
   ```
   (en producción: las mismas variables en Railway/Vercel. La clave privada
   solo la usa el servidor, nunca llega al navegador).
4. Reiniciar la app y subir una imagen desde **Inventario → editar
   producto**. Opcional: `NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT` si algún día se
   usa un dominio propio de ImageKit.

## 4. Pruebas realizadas (todas verificadas)

| Prueba | Resultado |
|---|---|
| Typecheck (`bunx tsc --noEmit`) | 0 errores en `src/` |
| `GET /api/upload-auth` sin sesión | `401 {"error":"No autenticado"}` |
| `GET /api/upload-auth` con sesión, sin claves | `503` con «ImageKit no está configurado: faltan IMAGEKIT_PUBLIC_KEY / IMAGEKIT_PRIVATE_KEY en el .env (Dashboard de ImageKit → Developer options)» |
| Subir imagen en el formulario sin claves | Toast con ese mismo mensaje claro (sin caer en errores genéricos) |
| E2E navegador — modal del POS | Miniatura `…?tr=w-400,h-400,c-at_max,q-80,f-webp` cargada de verdad desde el CDN (`naturalWidth=400`) |
| E2E navegador — «ver en grande» | Abre `…?tr=w-1200,h-1200,c-at_max,q-80,f-webp` (pestaña nueva) |
| E2E navegador — formulario de edición | Vista previa con la URL optimizada de 400 px, cargada |
| E2E — la lista de productos | Sigue SIN pedir imágenes (solo al abrir el modal, requisito de la iteración anterior) |
| Limpieza | Fila de demo eliminada; tabla `ImagenProducto` vacía; navegador cerrado |

## 5. Cambiar de proveedor en el futuro

El requisito original («poder cambiar entre servicios») queda resuelto así:
**toda** la integración con ImageKit vive en `src/lib/imagenes.ts`
(`subirImagen()` + `urlOptimizada()`) y la firma en una única ruta de API.
Los componentes, la validación y la base de datos solo conocen URLs; si
algún día se vuelve a Cloudinary u otro proveedor, basta reescribir ese
archivo (y su ruta de firma) — nada más cambia. La iteración anterior
implementaba eso con un patrón Strategy dentro del servicio Nest, que se
eliminó en esta por decisión propia de simplificar la arquitectura.

---

**Copias de los archivos tocados** (además de este informe):
`download/imagenes/` — `src/lib/imagenes.ts`,
`src/app/api/upload-auth/route.ts`, `src/app/api/productos/`,
`src/components/te-reparo/` (modal, POS e inventario),
`src/lib/validaciones.ts`, `prisma/schema.prisma`, `env.example`.
