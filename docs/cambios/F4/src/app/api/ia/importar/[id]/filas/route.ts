// /api/ia/importar/[id]/filas — la previsualización persistida (solo ADMIN).
//
// GET ?estado=&q=&page=&limit=  — tabla paginada del lado del servidor con
//     filtro por estado y búsqueda; incluye el producto emparejado (para el
//     diff lado a lado de ACTUALIZA/DUPLICADO) y los totales por estado.
// GET ?estado=ERROR&formato=csv — descarga CSV de errores para corregir y
//     reintentar solo lo fallido (plan §8.2 etapa 6).
//
// PATCH { filaId, datos?, incluida? } — edición in situ de cualquier campo
//     (el estado del lote debe ser BORRADOR). Al editar, la fila se revalida
//     con Zod: si queda válida y era ERROR pasa a NUEVO (decide el usuario);
//     si no, se devuelve el motivo y no se toca.
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth, requireTaller, csv, respuestaCsv } from '@/lib/http'
import { paginacionDesde, metaPaginacion } from '@/lib/paginacion'
import { TIPOS_PRODUCTO, MONEDAS, TIPOS_PAGO_OPERARIO } from '@/lib/constantes'
import { validarFila, type DatosFila } from '@/lib/ia/importar/pipeline'

type Ctx = { params: Promise<{ id: string }> }

const ESTADOS_FILA = ['NUEVO', 'ACTUALIZA', 'DUPLICADO', 'ERROR'] as const
type EstadoFila = (typeof ESTADOS_FILA)[number]

interface FilaUI {
  id: string
  numero: number
  estado: EstadoFila
  productoId: string | null
  confianza: number | null
  incluida: boolean
  error: string | null
  datos: DatosFila
  camposIa: Record<string, number> | null
  origen: Record<string, string | null> | null
  existente: { nombre: string; precio: number; moneda: string; cantidad: number; categoria: string } | null
}

/** Datos crudos de una fila ya persistida → forma para la UI. */
async function hidratar(loteId: string, filas: Array<{ id: string; numero: number; estado: string; productoId: string | null; confianza: unknown; incluida: boolean; error: string | null; datosJson: string; camposIaJson: string | null; origenJson: string | null }>): Promise<FilaUI[]> {
  const ids = [...new Set(filas.flatMap((f) => (f.productoId ? [f.productoId] : [])))]
  const productos = ids.length
    ? await db.producto.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true, precio: true, monedaPrecio: true, cantidad: true, categoria: true } })
    : []
  const porId = new Map(productos.map((p) => [p.id, p]))
  return filas.map((f) => ({
    id: f.id,
    numero: f.numero,
    estado: f.estado as EstadoFila,
    productoId: f.productoId,
    confianza: f.confianza === null ? null : Number(f.confianza),
    incluida: f.incluida,
    error: f.error,
    datos: JSON.parse(f.datosJson) as DatosFila,
    camposIa: f.camposIaJson ? (JSON.parse(f.camposIaJson) as Record<string, number>) : null,
    origen: f.origenJson ? (JSON.parse(f.origenJson) as Record<string, string | null>) : null,
    existente: f.productoId
      ? (() => {
          const p = porId.get(f.productoId)
          return p ? { nombre: p.nombre, precio: Number(p.precio), moneda: p.monedaPrecio, cantidad: p.cantidad, categoria: p.categoria } : null
        })()
      : null,
  }))
}

export const GET = route(async (req: NextRequest, ctx: Ctx) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { id } = await ctx.params
  const lote = await db.importacionLote.findUnique({ where: { id } })
  if (!lote) throw new ApiError(404, 'Lote de importación no encontrado')
  await requireTaller(req, usuario, lote.tallerId, { permitirInactivo: true })

  const url = new URL(req.url)
  const estado = url.searchParams.get('estado')
  const q = url.searchParams.get('q')?.trim() ?? ''

  const whereBase = { loteId: lote.id }
  const where = {
    ...whereBase,
    ...(estado && (ESTADOS_FILA as readonly string[]).includes(estado) ? { estado } : {}),
    ...(q
      ? {
          OR: [
            { datosJson: { contains: q, mode: 'insensitive' as const } },
            { origenJson: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  }

  // Descarga CSV (típicamente de errores, pero vale cualquier filtro).
  if (url.searchParams.get('formato') === 'csv') {
    const todas = await db.importacionFila.findMany({ where, orderBy: { numero: 'asc' }, take: 10_000 })
    const hidratadas = await hidratar(lote.id, todas)
    const filasCsv = hidratadas.map((f) => ({
      fila: f.numero,
      estado: f.estado,
      error: f.error ?? '',
      nombre: f.datos.nombre,
      codigoInterno: f.datos.codigoInterno ?? '',
      codigoBarras: f.datos.codigoBarras ?? '',
      categoria: f.datos.categoria ?? '',
      tipo: f.datos.tipo ?? '',
      cantidad: f.datos.cantidad ?? '',
      costo: f.datos.costo ?? '',
      precio: f.datos.precio ?? '',
      moneda: f.datos.moneda ?? '',
      unidad: f.datos.unidad ?? '',
      original: JSON.stringify(f.origen ?? {}),
    }))
    return respuestaCsv(csv(filasCsv), `errores-importacion-${lote.id.slice(-6)}.csv`)
  }

  const pag = paginacionDesde(req, 50)
  const porEstado = await db.importacionFila.groupBy({ by: ['estado'], where: whereBase, _count: { _all: true } })
  const incluidas = await db.importacionFila.count({ where: { ...whereBase, incluida: true } })

  if (!pag) {
    const filas = await db.importacionFila.findMany({ where, orderBy: { numero: 'asc' }, take: 100 })
    return NextResponse.json({ filas: await hidratar(lote.id, filas), totales: { ...Object.fromEntries(porEstado.map((e) => [e.estado, e._count._all])), incluidas } })
  }
  const [filas, total] = await Promise.all([
    db.importacionFila.findMany({ where, orderBy: { numero: 'asc' }, take: pag.limit, skip: pag.skip }),
    db.importacionFila.count({ where }),
  ])
  return NextResponse.json({
    filas: await hidratar(lote.id, filas),
    totales: { ...Object.fromEntries(porEstado.map((e) => [e.estado, e._count._all])), incluidas },
    page: pag.page,
    limit: pag.limit,
    ...metaPaginacion(total, pag.limit),
  })
})

const datosPatchSchema = z.object({
  nombre: z.string().trim().min(2, 'Nombre muy corto').max(160).nullable().optional(),
  codigoInterno: z.string().trim().max(40).nullable().optional(),
  codigoBarras: z.string().trim().max(40).nullable().optional(),
  categoria: z.string().trim().max(60).nullable().optional(),
  tipo: z.enum(TIPOS_PRODUCTO).nullable().optional(),
  cantidad: z.number().int('La cantidad debe ser entera').min(0, 'La cantidad no puede ser negativa').max(1_000_000).nullable().optional(),
  costo: z.number().min(0, 'El costo no puede ser negativo').max(10_000_000).nullable().optional(),
  precio: z.number().min(0, 'El precio no puede ser negativo').max(10_000_000).nullable().optional(),
  moneda: z.enum(MONEDAS).nullable().optional(),
  unidad: z.string().trim().max(20).nullable().optional(),
  stockMinimo: z.number().int().min(0).max(1_000_000).nullable().optional(),
  pagoOperarioTipo: z.enum(TIPOS_PAGO_OPERARIO).nullable().optional(),
  pagoOperarioValor: z.number().min(0).max(10_000_000).nullable().optional(),
  garantiaDias: z.number().int().min(0).max(3650).nullable().optional(),
})

const bodySchema = z.object({
  filaId: z.string(),
  datos: datosPatchSchema.optional(),
  incluida: z.boolean().optional(),
})

/** PATCH — edición in situ + incluir/excluir. */
export const PATCH = route(async (req: NextRequest, ctx: Ctx) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { id } = await ctx.params
  const cuerpo = bodySchema.parse(await req.json())

  const lote = await db.importacionLote.findUnique({ where: { id } })
  if (!lote) throw new ApiError(404, 'Lote de importación no encontrado')
  await requireTaller(req, usuario, lote.tallerId, { permitirInactivo: true })
  if (lote.estado !== 'BORRADOR') throw new ApiError(400, `El lote ya está ${lote.estado}: solo se edita en revisión (BORRADOR)`)

  const fila = await db.importacionFila.findUnique({ where: { id: cuerpo.filaId } })
  if (!fila || fila.loteId !== lote.id) throw new ApiError(404, 'Fila no encontrada en este lote')

  const datos = JSON.parse(fila.datosJson) as DatosFila
  let estado = fila.estado
  let error: string | null = fila.error
  const presentes = new Set(datos.presentes)

  if (cuerpo.datos) {
    for (const [campo, valor] of Object.entries(cuerpo.datos)) {
      if (valor === undefined) continue
      ;(datos as unknown as Record<string, unknown>)[campo] = valor
      if (valor === null || valor === '') presentes.delete(campo)
      else presentes.add(campo)
    }
    datos.presentes = [...presentes]
    // revalidación determinista (la IA propuso; el validador dispone)
    const motivo = validarFila(datos)
    if (motivo) {
      throw new ApiError(400, motivo)
    }
    if (estado === 'ERROR') {
      // corregida a mano por el usuario: pasa a NUEVO (sin emparejamiento)
      estado = 'NUEVO'
      error = null
    }
  }

  let incluida = cuerpo.incluida ?? fila.incluida
  if (estado === 'ERROR' && incluida) {
    throw new ApiError(400, 'La fila sigue con errores: corríjala antes de incluirla')
  }

  const actualizada = await db.importacionFila.update({
    where: { id: fila.id },
    data: { datosJson: JSON.stringify(datos), estado, error, incluida },
  })
  return NextResponse.json({ fila: { id: actualizada.id, estado: actualizada.estado, incluida: actualizada.incluida } })
})
