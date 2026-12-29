import { NextResponse, type NextRequest } from 'next/server'
import { getUploadAuthParams } from '@imagekit/next/server'
import { route, ApiError, requireAuth } from '@/lib/http'

/**
 * GET /api/upload-auth — firma la subida de una imagen a ImageKit.io.
 *
 * El navegador nunca ve la clave privada de ImageKit: este endpoint (que
 * exige sesión iniciada) la usa en el servidor para firmar (HMAC-SHA1 de
 * token+expire) y devolver { token, expire, signature, publicKey }. Con
 * esos parámetros el navegador sube el archivo DIRECTO a ImageKit con
 * upload() de @imagekit/next — el archivo no pasa por el servidor de la
 * app (integración oficial: https://imagekit.io/docs/integration/nextjs).
 *
 * Variables requeridas: IMAGEKIT_PUBLIC_KEY e IMAGEKIT_PRIVATE_KEY (ver
 * .env.example); la firma caduca a los 30 minutos por defecto.
 */
export const GET = route(async (req: NextRequest) => {
  await requireAuth(req)

  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY
  if (!privateKey || !publicKey) {
    throw new ApiError(
      503,
      'ImageKit no está configurado: faltan IMAGEKIT_PUBLIC_KEY / IMAGEKIT_PRIVATE_KEY en el .env (Dashboard de ImageKit → Developer options)'
    )
  }

  const { token, expire, signature } = getUploadAuthParams({ privateKey, publicKey })
  return NextResponse.json({ token, expire, signature, publicKey })
})
