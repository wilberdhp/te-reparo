'use client'

// Imágenes de productos — ImageKit.io integrado directamente en Next.js
// (https://imagekit.io/docs/integration/nextjs), sin servicio intermedio:
//
// 1. subirImagen(): pide a /api/upload-auth la firma (la clave PRIVADA de
//    ImageKit vive solo en el servidor; el navegador sube el archivo
//    directo a ImageKit con upload() de @imagekit/next).
// 2. urlOptimizada(): ImageKit comprime y convierte AL VUELO con
//    transformaciones en la URL (?tr=…): la app guarda la URL original en
//    la tabla ImagenProducto y cada vista pide el tamaño que necesita —
//    WebP, calidad 80, encajada en el tamaño pedido sin agrandarla
//    (c-at_max). Ejemplo real verificado contra el CDN:
//    ik.imagekit.io/demo/default-image.jpg?tr=w-1200,h-1200,c-at_max,q-80,f-webp
//    → image/webp 1000x1000 (el original no se agranda), 91 KB vs 129 KB.
//
// Variables (ver .env.example): IMAGEKIT_PUBLIC_KEY e IMAGEKIT_PRIVATE_KEY
// en el servidor; NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT solo si se usa un
// dominio propio de ImageKit (por defecto basta https://ik.imagekit.io/).

import { upload } from '@imagekit/next'

/** Carpeta de ImageKit para las imágenes de productos. */
const CARPETA_IMAGEKIT = '/te-reparo/productos'

/**
 * Sube una imagen a ImageKit desde el navegador y devuelve su URL.
 * El archivo no pasa por el servidor: solo pasa la firma de /api/upload-auth.
 */
export async function subirImagen(archivo: File): Promise<string> {
  const res = await fetch('/api/upload-auth')
  const texto = await res.text()
  const datos = texto
    ? (JSON.parse(texto) as { token?: string; expire?: number; signature?: string; publicKey?: string; message?: string; error?: string })
    : {}
  if (!res.ok || !datos.token || !datos.expire || !datos.signature || !datos.publicKey) {
    throw new Error(datos.message ?? datos.error ?? `Error ${res.status} al autorizar la subida`)
  }

  try {
    const resultado = await upload({
      file: archivo,
      fileName: archivo.name || 'imagen',
      folder: CARPETA_IMAGEKIT,
      useUniqueFileName: true,
      token: datos.token,
      expire: datos.expire,
      signature: datos.signature,
      publicKey: datos.publicKey,
    })
    if (!resultado?.url) throw new Error('ImageKit no devolvió la URL de la imagen')
    return resultado.url
  } catch (e) {
    // Los errores del SDK (ImageKitInvalidRequestError, ImageKitUploadNetworkError, …) traen .message
    throw new Error(e instanceof Error ? e.message : 'Error al subir la imagen a ImageKit')
  }
}

/**
 * URL optimizada por ImageKit: añade ?tr=w-<ancho>,h-<ancho>,c-at_max,q-80,f-webp.
 * ImageKit genera la versión WebP al vuelo (compresión y formato los hace
 * ImageKit, no la app). Solo transforma URLs de ImageKit; cualquier otra
 * URL se devuelve tal cual.
 */
export function urlOptimizada(url: string, ancho: number): string {
  const base = process.env.NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT
  const esImageKit = (base && url.startsWith(base)) || url.includes('ik.imagekit.io/')
  if (!esImageKit) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}tr=w-${ancho},h-${ancho},c-at_max,q-80,f-webp`
}

export interface ImagenProducto {
  id: string
  url: string
}

/** Imágenes de un producto (se piden SOLO al abrir el modal, no con la lista). */
export async function cargarImagenes(productoId: string): Promise<ImagenProducto[]> {
  const res = await fetch(`/api/productos/imagenes?productoId=${encodeURIComponent(productoId)}`, { cache: 'no-store' })
  const datos = (await res.json()) as { imagenes?: ImagenProducto[]; error?: string }
  if (!res.ok) throw new Error(datos.error ?? `Error ${res.status}`)
  return datos.imagenes ?? []
}
