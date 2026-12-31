// /api/ia/importar — listado de lotes para el historial del módulo (solo ADMIN).
// GET: últimos 30 lotes con taller, autor y resumen (si ya se calculó).
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, requireAuth } from '@/lib/http'

export const GET = route(async (req: NextRequest) => {
  await requireAuth(req, ['ADMIN'])
  const lotes = await db.importacionLote.findMany({ orderBy: { createdAt: 'desc' }, take: 30 })
  const [talleres, usuarios] = await Promise.all([
    db.taller.findMany({ select: { id: true, nombre: true } }),
    db.usuario.findMany({ select: { id: true, nombre: true } }),
  ])
  const nombreTaller = new Map(talleres.map((t) => [t.id, t.nombre]))
  const nombreUsuario = new Map(usuarios.map((u) => [u.id, u.nombre]))
  return NextResponse.json({
    importaciones: lotes.map((l) => ({
      id: l.id,
      origen: l.origen,
      estado: l.estado,
      taller: nombreTaller.get(l.tallerId) ?? l.tallerId,
      hechoPor: nombreUsuario.get(l.usuarioId) ?? l.usuarioId,
      totalFilas: l.totalFilas,
      resumen: l.resumenJson ? JSON.parse(l.resumenJson) : null,
      createdAt: l.createdAt,
      confirmadoAt: l.confirmadoAt,
    })),
  })
})
