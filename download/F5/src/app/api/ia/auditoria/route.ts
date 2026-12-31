// /api/ia/auditoria — acción 🧹 Auditoría (F5, plan §7; solo ADMIN).
//
// POST { tallerId, conIa?, conversacionId? }:
//  1. Reglas deterministas (gratis, exactas) sobre el catálogo del taller
//     activo + la suma firmada de movimientos por producto.
//  2. IA OPCIONAL (1 llamada, presupuesto general): categoría canónica de
//     los grupos variantes y confirmar/descartar los pares de duplicados.
//     Sin proveedor o si falla → fallback mecánico (mayoritaria / umbral
//     estricto) y la nota correspondiente.
//
// Los hallazgos NO se persisten (plan §9): se calculan en vivo y se
// devuelven al panel; lo aplicado queda en AuditLog y en movimientos.
// La tarjeta del chat guarda solo el resumen.
import { NextResponse, type NextRequest } from 'next/server'
import { generateText } from 'ai'
import { z } from 'zod'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { modeloActual } from '@/lib/ia/chat'
import { limiteIaExcedido, registrarLlamadaIa, sumarTokensIa } from '@/lib/ia/rate-limit-ia'
import {
  auditarProducto,
  completarCostoSugerido,
  gruposCategoriasVariantes,
  hallazgoCategoria,
  hallazgoDuplicado,
  interpretarNormalizacion,
  paresDuplicados,
  promptNormalizacion,
  MAX_POR_REGLA,
  UMBRAL_DUPLICADO_AUDITORIA,
  UMBRAL_DUPLICADO_CON_IA,
  type Hallazgo,
  type ProductoAudit,
  type ResumenAuditoria,
  type Severidad,
  type SumasMovimiento,
  type ClaveRegla,
} from '@/lib/ia/auditoria/reglas'

const bodySchema = z.object({
  tallerId: z.string().min(1, 'Debe especificar un taller'),
  conIa: z.boolean().optional().default(true),
  conversacionId: z.string().optional(),
})

/** Volcado del catálogo del taller (activos) en formato de reglas. */
async function cargarProductos(tallerId: string): Promise<{ activos: ProductoAudit[]; inactivos: number }> {
  const filas = await db.producto.findMany({
    where: { tallerId },
    select: {
      id: true, codigoInterno: true, codigoBarras: true, categoria: true, nombre: true, tipo: true,
      cantidad: true, costo: true, unidad: true, stockMinimo: true, precio: true, monedaPrecio: true,
      pagoOperarioTipo: true, pagoOperarioValor: true, garantiaDias: true, activo: true,
    },
    take: 10_000,
  })
  const todos: ProductoAudit[] = filas.map((p) => ({
    ...p,
    costo: Number(p.costo),
    precio: Number(p.precio),
    pagoOperarioValor: Number(p.pagoOperarioValor),
  }))
  return {
    activos: todos.filter((p) => p.activo),
    inactivos: todos.length - todos.filter((p) => p.activo).length,
  }
}

/** Sumas de movimientos por producto (firmadas según el tipo; §7 invariante). */
async function sumasPorProducto(ids: string[]): Promise<Map<string, SumasMovimiento>> {
  const out = new Map<string, SumasMovimiento>()
  if (ids.length === 0) return out
  const grupos = await db.movimientoInventario.groupBy({
    by: ['productoId', 'tipo'],
    where: { productoId: { in: ids } },
    _sum: { cantidad: true },
  })
  for (const g of grupos) {
    const suma = out.get(g.productoId) ?? {}
    suma[g.tipo as keyof SumasMovimiento] = (suma[g.tipo as keyof SumasMovimiento] ?? 0) + (g._sum.cantidad ?? 0)
    out.set(g.productoId, suma)
  }
  return out
}

export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { tallerId, conIa, conversacionId } = bodySchema.parse(await req.json())

  const taller = await requireTaller(req, usuario, tallerId)

  // 1 · Catálogo + movimientos (reglas deterministas).
  const { activos, inactivos } = await cargarProductos(taller.id)
  const sumas = await sumasPorProducto(activos.map((p) => p.id))

  const hallazgos: Hallazgo[] = []
  const truncadas: Partial<Record<ClaveRegla, number>> = {}
  const porReglaConteo = new Map<ClaveRegla, number>()
  const agregar = (h: Hallazgo): void => {
    const clave = h.regla
    const ya = porReglaConteo.get(clave) ?? 0
    if (ya >= MAX_POR_REGLA) {
      truncadas[clave] = (truncadas[clave] ?? 0) + 1
      return
    }
    porReglaConteo.set(clave, ya + 1)
    hallazgos.push(h)
  }

  for (const p of activos) {
    for (const h of auditarProducto(p, sumas.get(p.id) ?? null)) agregar(h)
  }
  completarCostoSugerido(hallazgos, activos)

  // 2 · Categorías variantes + duplicados (mecánico primero).
  const grupos = gruposCategoriasVariantes(activos)
  // Con IA se barrunden a 0.72 (ella confirma/descarta); si la IA no está o
  // falla, se filtran al umbral estricto 0.82 para no llenar el panel de ruido.
  const paresTodos = paresDuplicados(activos, UMBRAL_DUPLICADO_CON_IA)

  // 3 · IA opcional: canónica + confirmación de duplicados (1 llamada).
  let conIaReal = false
  let iaNota: string | null = null
  let tokensIn: number | undefined
  let tokensOut: number | undefined
  let canonicaPorGrupo = new Map<number, string>()
  let duplicadoPorPar = new Map<number, { confirmado: boolean; confianza: number; razon: string }>()

  if (conIa && (grupos.length > 0 || paresTodos.length > 0)) {
    if (limiteIaExcedido(usuario.id)) {
      iaNota = 'límite de IA alcanzado esta hora (30 llamadas): se usó el análisis mecánico'
    } else {
      try {
        const { model } = await modeloActual()
        registrarLlamadaIa(usuario.id)
        const { system, user } = promptNormalizacion(grupos, paresTodos)
        const { text, usage } = await generateText({
          model,
          system,
          prompt: user,
          maxOutputTokens: 1200,
          abortSignal: AbortSignal.timeout(45_000),
        })
        if (usage) {
          tokensIn = usage.inputTokens
          tokensOut = usage.outputTokens
          sumarTokensIa(usuario.id, usage.inputTokens ?? 0, usage.outputTokens ?? 0)
        }
        const interpretado = interpretarNormalizacion(text, grupos.length, paresTodos.length)
        if (interpretado) {
          canonicaPorGrupo = interpretado.categorias
          duplicadoPorPar = interpretado.duplicados
          conIaReal = true
        } else {
          iaNota = 'el proveedor no devolvió JSON válido: se usó el análisis mecánico'
        }
      } catch (e) {
        iaNota = e instanceof Error ? e.message : 'el proveedor no respondió'
      }
    }
  }

  // Duplicados finales: con IA, la lista amplia con su veredicto; sin IA
  // (o fallida), solo los «casi idénticos» del umbral estricto.
  const pares = conIaReal ? paresTodos : paresTodos.filter((p) => p.similitud >= UMBRAL_DUPLICADO_AUDITORIA || p.similitud >= 1)

  // Hallazgos de grupos y pares (post-IA).
  grupos.forEach((g, i) => {
    const canonica = canonicaPorGrupo.get(i)
    if (canonica && canonica !== g.sugerida) {
      agregar(hallazgoCategoria(g, i, canonica))
    } else {
      agregar(hallazgoCategoria(g, i))
    }
  })
  pares.forEach((par, i) => {
    const ia = duplicadoPorPar.get(i)
    if (ia && !ia.confirmado) return // la IA lo descartó: menos ruido
    agregar(hallazgoDuplicado(par, i, ia))
  })

  // Resumen por severidad y regla.
  const porSeveridad: Record<Severidad, number> = { ALTA: 0, MEDIA: 0, BAJA: 0 }
  for (const h of hallazgos) porSeveridad[h.severidad]++
  const porRegla: Partial<Record<ClaveRegla, number>> = {}
  for (const h of hallazgos) porRegla[h.regla] = (porRegla[h.regla] ?? 0) + 1

  const resumen: ResumenAuditoria = {
    productosAnalizados: activos.length,
    productosInactivos: inactivos,
    total: hallazgos.length,
    porSeveridad,
    porRegla,
    corregibles: hallazgos.filter((h) => h.correcciones.length > 0).length,
    truncadas,
    conIa: conIaReal,
    iaNota,
    tokensIn,
    tokensOut,
    analizadoAt: new Date().toISOString(),
  }

  // Tarjeta en la conversación: SOLO el resumen (los hallazgos viven en el
  // panel, en memoria del cliente; se recalculan al volver a analizar).
  let conversacionParaTarjeta = conversacionId ?? null
  if (conversacionParaTarjeta) {
    const conversacion = await db.aiConversacion.findUnique({ where: { id: conversacionParaTarjeta } })
    if (!conversacion || conversacion.usuarioId !== usuario.id) conversacionParaTarjeta = null
  }
  if (conversacionParaTarjeta) {
    await db.aiMensaje.create({
      data: {
        conversacionId: conversacionParaTarjeta,
        rol: 'ASSISTANT',
        contenido: `Análisis de inventario terminado: ${hallazgos.length} hallazgo${hallazgos.length === 1 ? '' : 's'} (${porSeveridad.ALTA} alto${porSeveridad.ALTA === 1 ? '' : 's'}, ${porSeveridad.MEDIA} medio${porSeveridad.MEDIA === 1 ? '' : 's'}, ${porSeveridad.BAJA} bajo${porSeveridad.BAJA === 1 ? '' : 's'}), ${resumen.corregibles} con corrección propuesta.`,
        tipoTarjeta: 'AUDITORIA',
        payloadJson: JSON.stringify({ estado: 'HALLAZGOS', resumenAuditoria: resumen }),
      },
    })
    await db.aiConversacion.update({ where: { id: conversacionParaTarjeta }, data: { updatedAt: new Date() } })
  }

  await registrarLog({
    req,
    usuarioId: usuario.id,
    tallerId: taller.id,
    accion: 'AUDITORIA_IA',
    entidad: 'Producto',
    entidadId: taller.id,
    resultado: 'OK',
    despues: { fase: 'analizar', hallazgos: hallazgos.length, porSeveridad, conIa: conIaReal, tokensIn, tokensOut },
  })

  return NextResponse.json({ hallazgos, resumen })
})
