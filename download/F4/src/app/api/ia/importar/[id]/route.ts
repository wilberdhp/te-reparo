// /api/ia/importar/[id] — detalle de un lote (solo ADMIN).
//
// GET: lote + estructura detectada + totales por estado (para reabrir la
//      previsualización sin gastar IA).
// POST: descartar un lote BORRADOR (queda DESCARTADO para auditoría; sus
//      filas se conservan). Un lote CONFIRMADO no se puede descartar.
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'

type Ctx = { params: Promise<{ id: string }> }

export const GET = route(async (req: NextRequest, ctx: Ctx) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { id } = await ctx.params
  const lote = await db.importacionLote.findUnique({ where: { id } })
  if (!lote) throw new ApiError(404, 'Lote de importación no encontrado')
  await requireTaller(req, usuario, lote.tallerId, { permitirInactivo: true })

  const porEstado = await db.importacionFila.groupBy({
    by: ['estado'],
    where: { loteId: lote.id },
    _count: { _all: true },
  })
  const incluidas = await db.importacionFila.count({ where: { loteId: lote.id, incluida: true } })
  return NextResponse.json({
    lote: {
      id: lote.id,
      origen: lote.origen,
      estado: lote.estado,
      tallerId: lote.tallerId,
      estructura: lote.estructuraJson ? JSON.parse(lote.estructuraJson) : null,
      totalFilas: lote.totalFilas,
      chunksTotal: lote.chunksTotal,
      chunksHechos: lote.chunksHechos,
      resumen: lote.resumenJson ? JSON.parse(lote.resumenJson) : null,
      createdAt: lote.createdAt,
      confirmadoAt: lote.confirmadoAt,
    },
    totales: {
      ...Object.fromEntries(porEstado.map((e) => [e.estado, e._count._all])),
      incluidas,
    },
  })
})

/** POST — descartar (solo BORRADOR). */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { id } = await ctx.params
  const lote = await db.importacionLote.findUnique({ where: { id } })
  if (!lote) throw new ApiError(404, 'Lote de importación no encontrado')
  await requireTaller(req, usuario, lote.tallerId, { permitirInactivo: true })
  if (lote.estado !== 'BORRADOR') {
    throw new ApiError(400, `Solo se descartan lotes en revisión (BORRADOR); este está ${lote.estado}`)
  }
  await db.importacionLote.update({ where: { id }, data: { estado: 'DESCARTADO' } })
  await registrarLog({
    req,
    usuarioId: usuario.id,
    tallerId: lote.tallerId,
    accion: 'IMPORTAR_IA',
    entidad: 'ImportacionLote',
    entidadId: lote.id,
    resultado: 'OK',
    despues: { fase: 'descartar', filas: lote.totalFilas },
  })
  return NextResponse.json({ ok: true })
})
