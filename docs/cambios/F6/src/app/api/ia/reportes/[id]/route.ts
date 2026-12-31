// /api/ia/reportes/[id] — un informe generado (solo ADMIN).
// GET: el informe completo (markdown + metadatos) para reabrirlo desde el
// historial sin repetir la llamada al proveedor.
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'

type Ctx = { params: Promise<{ id: string }> }

export const GET = route<Ctx>(async (req: NextRequest, ctx: Ctx) => {
  await requireAuth(req, ['ADMIN'])
  const { id } = await ctx.params

  const informe = await db.aiInforme.findUnique({ where: { id } })
  if (!informe) throw new ApiError(404, 'Informe no encontrado')

  return NextResponse.json({
    informe: {
      id: informe.id,
      tipo: informe.tipo,
      plantilla: informe.plantilla,
      titulo: informe.titulo,
      pregunta: informe.pregunta,
      tallerId: informe.tallerId,
      periodoDesde: informe.periodoDesde,
      periodoHasta: informe.periodoHasta,
      contenidoMd: informe.contenidoMd,
      tokensIn: informe.tokensIn,
      tokensOut: informe.tokensOut,
      createdAt: informe.createdAt,
    },
  })
})
