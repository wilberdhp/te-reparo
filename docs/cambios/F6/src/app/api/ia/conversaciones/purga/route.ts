// /api/ia/conversaciones/purga — mantenimiento (F6, plan §11: "purga de
// conversaciones"). Solo ADMIN: el dueño decide cuánta historia del chat
// conserva el negocio.
//
// GET ?dias=30  → vista previa: cuántas conversaciones y mensajes quedarían
//                 fuera (nada se borra).
// POST { dias } → borra TODAS las conversaciones (de todos los usuarios: es
//                 mantenimiento del módulo) cuya última actividad (updatedAt)
//                 sea anterior a hoy - dias. Los mensajes caen en cascada.
//                 Queda en AuditLog con el conteo.
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'
import { registrarLog } from '@/lib/audit'

const DIAS_PERMITIDOS = [7, 30, 60, 90] as const

function cutoffDe(dias: number): Date {
  return new Date(Date.now() - dias * 24 * 60 * 60 * 1000)
}

/** GET — vista previa de la purga (conteo, sin borrar nada). */
export const GET = route(async (req: NextRequest) => {
  await requireAuth(req, ['ADMIN'])
  const dias = parseInt(new URL(req.url).searchParams.get('dias') ?? '30', 10)
  if (!DIAS_PERMITIDOS.includes(dias as (typeof DIAS_PERMITIDOS)[number])) {
    throw new ApiError(400, `Días inválidos: use uno de ${DIAS_PERMITIDOS.join(', ')}`)
  }
  const cutoff = cutoffDe(dias)
  const [conversaciones, mensajes] = await Promise.all([
    db.aiConversacion.count({ where: { updatedAt: { lt: cutoff } } }),
    db.aiMensaje.count({
      where: { conversacion: { updatedAt: { lt: cutoff } } },
    }),
  ])
  return NextResponse.json({ dias, conversaciones, mensajes })
})

const bodySchema = z.object({
  dias: z.union([z.literal(7), z.literal(30), z.literal(60), z.literal(90)]),
})

/** POST — ejecuta la purga (borrado masivo transaccional, con cascada). */
export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { dias } = bodySchema.parse(await req.json())
  const cutoff = cutoffDe(dias)

  const resultado = await db.$transaction(async (tx) => {
    const antiguas = await tx.aiConversacion.findMany({
      where: { updatedAt: { lt: cutoff } },
      select: { id: true },
    })
    // Los mensajes caen por onDelete: Cascade del esquema; el deleteMany de
    // mensajes primero evita depender del motor y mantiene el conteo exacto.
    const mensajes = await tx.aiMensaje.deleteMany({
      where: { conversacion: { updatedAt: { lt: cutoff } } },
    })
    const conversaciones = await tx.aiConversacion.deleteMany({
      where: { updatedAt: { lt: cutoff } },
    })
    return { conversaciones: conversaciones.count, mensajes: mensajes.count, ids: antiguas.length }
  })

  await registrarLog({
    req,
    usuarioId: usuario.id,
    accion: 'PURGA_CONVERSACIONES_IA',
    entidad: 'AiConversacion',
    resultado: 'OK',
    antes: { dias, corte: cutoff.toISOString() },
    despues: { conversaciones: resultado.conversaciones, mensajes: resultado.mensajes },
  })

  return NextResponse.json({
    ok: true,
    dias,
    conversaciones: resultado.conversaciones,
    mensajes: resultado.mensajes,
  })
})
