import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'

/**
 * GET /api/productos/imagenes?productoId= — URLs de las imágenes de un
 * producto (tabla ImagenProducto: cada URL asociada al id del producto).
 *
 * Solo se pide al pulsar el botón «ver imágenes» (POS e inventario): el
 * listado de productos NUNCA carga las imágenes con la lista.
 */
export const GET = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req)
  const productoId = new URL(req.url).searchParams.get('productoId')
  if (!productoId) throw new ApiError(400, 'Falta productoId')

  const producto = await db.producto.findUnique({ where: { id: productoId } })
  if (!producto) throw new ApiError(404, 'Producto no encontrado')
  await requireTaller(req, usuario, producto.tallerId, { permitirInactivo: true })

  const imagenes = await db.imagenProducto.findMany({
    where: { productoId },
    orderBy: [{ orden: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, url: true },
  })
  return NextResponse.json({ imagenes })
})
