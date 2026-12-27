// /api/ia/conversaciones/[id] — detalle de una conversación (solo ADMIN).
// GET: la conversación con todos sus mensajes (para retomarla).
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'

type Ctx = { params: Promise<{ id: string }> }

/** GET /api/ia/conversaciones/[id] — mensajes de una conversación propia. */
export const GET = route<Ctx>(async (req: NextRequest, ctx: Ctx) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { id } = await ctx.params

  const conversacion = await db.aiConversacion.findUnique({
    where: { id },
    include: { mensajes: { orderBy: { createdAt: 'asc' } } },
  })
  if (!conversacion) throw new ApiError(404, 'Conversación no encontrada')
  if (conversacion.usuarioId !== usuario.id) throw new ApiError(403, 'Conversación de otro usuario')

  return NextResponse.json({
    conversacion: {
      id: conversacion.id,
      titulo: conversacion.titulo,
      tallerId: conversacion.tallerId,
      createdAt: conversacion.createdAt,
      updatedAt: conversacion.updatedAt,
      mensajes: conversacion.mensajes.map((m) => ({
        id: m.id,
        rol: m.rol,
        contenido: m.contenido,
        tipoTarjeta: m.tipoTarjeta,
        payload: m.payloadJson ? JSON.parse(m.payloadJson) : null,
        accion: m.accionJson ? JSON.parse(m.accionJson) : null,
        createdAt: m.createdAt,
      })),
    },
  })
})
