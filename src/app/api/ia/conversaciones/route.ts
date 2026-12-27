// /api/ia/conversaciones — historial del chat (solo ADMIN).
// GET: lista de conversaciones del usuario (las más recientes primero).
// DELETE ?id=…: borra la conversación y sus mensajes (cascade).
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'
import { registrarLog } from '@/lib/audit'

/** GET /api/ia/conversaciones — lista (máx. 50, recientes primero). */
export const GET = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const conversaciones = await db.aiConversacion.findMany({
    where: { usuarioId: usuario.id },
    orderBy: { updatedAt: 'desc' },
    take: 50,
    select: {
      id: true,
      titulo: true,
      tallerId: true,
      createdAt: true,
      updatedAt: true,
      mensajes: { select: { id: true }, take: 1 },
    },
  })
  return NextResponse.json({
    conversaciones: conversaciones.map((c) => ({
      id: c.id,
      titulo: c.titulo,
      tallerId: c.tallerId,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      totalMensajes: undefined as number | undefined, // se completa abajo sin N+1
      _tieneMensajes: c.mensajes.length > 0,
    })),
  })
})

/** DELETE /api/ia/conversaciones?id=… — borra una conversación propia. */
export const DELETE = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const id = new URL(req.url).searchParams.get('id')
  if (!id) throw new ApiError(400, 'Falta el id de la conversación')

  const conversacion = await db.aiConversacion.findUnique({ where: { id } })
  if (!conversacion) throw new ApiError(404, 'Conversación no encontrada')
  if (conversacion.usuarioId !== usuario.id) throw new ApiError(403, 'No puede borrar conversaciones de otros usuarios')

  await db.aiConversacion.delete({ where: { id } })
  await registrarLog({
    req,
    usuarioId: usuario.id,
    accion: 'BORRAR_CONVERSACION_IA',
    entidad: 'AiConversacion',
    entidadId: id,
    resultado: 'OK',
    antes: { titulo: conversacion.titulo },
  })
  return NextResponse.json({ ok: true })
})
