// /api/ia/reportes — generación y listado de informes (solo ADMIN, plan §6).
//
// POST { plantilla, desde, hasta, todosTalleres, tallerId?, conversacionId? }
//   1. Rate limit (1 llamada IA: la redacción; los agregados son gratis).
//   2. Calcula los agregados con Prisma (cifras exactas, reportes.ts).
//   3. Redacta el informe CON STREAMING (NDJSON, una línea JSON por evento):
//        {"tipo":"meta",…} → {"tipo":"chunk","texto":…}… → {"tipo":"fin",…}
//      Al terminar persiste el informe en AiInforme y, si venía con
//      conversacionId, deja el mensaje-tarjeta en esa conversación.
//
// GET — últimos 30 informes (para el historial del módulo).
import { NextResponse, type NextRequest } from 'next/server'
import { streamText } from 'ai'
import { z } from 'zod'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { modeloActual } from '@/lib/ia/chat'
import { limiteIaExcedido, registrarLlamadaIa, sumarTokensIa, estadoLlamadasIa } from '@/lib/ia/rate-limit-ia'
import {
  PLANTILLAS_REPORTE,
  calcularReporte,
  promptRedaccion,
  validarPeriodo,
  esPlantilla,
  tituloDe,
  type ContextoReporte,
} from '@/lib/ia/reportes'

const bodySchema = z.object({
  plantilla: z.string().refine(esPlantilla, 'Plantilla de informe desconocida'),
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de inicio inválida (AAAA-MM-DD)'),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de fin inválida (AAAA-MM-DD)'),
  todosTalleres: z.boolean().optional().default(false),
  tallerId: z.string().nullable().optional(),
  conversacionId: z.string().optional(),
})

/** GET /api/ia/reportes — últimos 30 informes generados. */
export const GET = route(async (req: NextRequest) => {
  await requireAuth(req, ['ADMIN'])
  const informes = await db.aiInforme.findMany({ orderBy: { createdAt: 'desc' }, take: 30 })
  const [talleres, usuarios] = await Promise.all([
    db.taller.findMany({ select: { id: true, nombre: true } }),
    db.usuario.findMany({ select: { id: true, nombre: true } }),
  ])
  const nombreTaller = new Map(talleres.map((t) => [t.id, t.nombre]))
  const nombreUsuario = new Map(usuarios.map((u) => [u.id, u.nombre]))
  return NextResponse.json({
    informes: informes.map((i) => ({
      id: i.id,
      tipo: i.tipo,
      plantilla: i.plantilla,
      titulo: i.titulo,
      pregunta: i.pregunta,
      taller: i.tallerId ? (nombreTaller.get(i.tallerId) ?? i.tallerId) : 'Todos los talleres',
      generadoPor: nombreUsuario.get(i.usuarioId) ?? i.usuarioId,
      periodoDesde: i.periodoDesde,
      periodoHasta: i.periodoHasta,
      createdAt: i.createdAt,
    })),
    plantillas: PLANTILLAS_REPORTE,
  })
})

/** POST /api/ia/reportes — genera un informe (streaming NDJSON). */
export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const cuerpo = bodySchema.parse(await req.json())

  // Conversación destino (propia) si el informe se pidió desde el chat.
  if (cuerpo.conversacionId) {
    const conversacion = await db.aiConversacion.findUnique({ where: { id: cuerpo.conversacionId } })
    if (!conversacion) throw new ApiError(404, 'Conversación no encontrada')
    if (conversacion.usuarioId !== usuario.id) throw new ApiError(403, 'Conversación de otro usuario')
  }

  if (limiteIaExcedido(usuario.id)) {
    throw new ApiError(429, 'Límite de IA alcanzado (30 llamadas/hora). Espere un poco e intente de nuevo.')
  }

  // Período civil en la zona del negocio + alcance (taller o todos).
  const { desde, hasta } = validarPeriodo(cuerpo.desde, cuerpo.hasta)
  let ctx: ContextoReporte
  if (cuerpo.todosTalleres) {
    ctx = { plantilla: cuerpo.plantilla as ContextoReporte['plantilla'], desde, hasta, tallerId: null, nombreTaller: 'todos los talleres' }
  } else {
    const taller = await requireTaller(req, usuario, cuerpo.tallerId)
    ctx = { plantilla: cuerpo.plantilla as ContextoReporte['plantilla'], desde, hasta, tallerId: taller.id, nombreTaller: taller.nombre }
  }

  // Agregados (gratis, exactos) ANTES de gastar la llamada al proveedor.
  const resultado = await calcularReporte(ctx)

  // Proveedor y modelo configurados (503 con mensaje útil si no).
  let model: Awaited<ReturnType<typeof modeloActual>>['model']
  try {
    ;({ model } = await modeloActual())
  } catch (e) {
    throw new ApiError(503, e instanceof Error ? e.message : 'IA no configurada')
  }

  registrarLlamadaIa(usuario.id)
  const { system, user } = promptRedaccion(resultado)
  const redaccion = streamText({
    model,
    system,
    prompt: user,
    maxOutputTokens: 2200,
    abortSignal: AbortSignal.timeout(150_000),
  })

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let abierto = true
      const enviar = (obj: unknown) => {
        if (!abierto) return
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'))
        } catch {
          abierto = false // el cliente se desconectó; seguimos para persistir
        }
      }

      enviar({
        tipo: 'meta',
        titulo: resultado.titulo,
        plantilla: ctx.plantilla,
        desde: cuerpo.desde,
        hasta: cuerpo.hasta,
        todosLosTalleres: cuerpo.todosTalleres,
        taller: ctx.nombreTaller,
      })

      // Streaming de la redacción; acumulamos el texto para persistirlo.
      let texto = ''
      let errorGeneracion: string | null = null
      try {
        for await (const trozo of redaccion.textStream) {
          texto += trozo
          enviar({ tipo: 'chunk', texto: trozo })
        }
      } catch (e) {
        errorGeneracion = e instanceof Error ? e.message : 'Error durante la redacción'
        enviar({ tipo: 'error', mensaje: `La redacción se interrumpió: ${errorGeneracion}` })
      }

      // Uso de tokens (best effort: si el stream falló puede no estar).
      let tokensIn: number | null = null
      let tokensOut: number | null = null
      try {
        const usage = await redaccion.usage
        tokensIn = usage?.inputTokens ?? null
        tokensOut = usage?.outputTokens ?? null
      } catch {
        /* sin datos de uso */
      }
      if (tokensIn || tokensOut) sumarTokensIa(usuario.id, tokensIn ?? 0, tokensOut ?? 0)

      // Persistencia: el informe (si hay texto) + el mensaje en la conversación.
      let informeId: string | null = null
      if (texto.trim().length > 0) {
        const informe = await db.aiInforme.create({
          data: {
            usuarioId: usuario.id,
            tallerId: ctx.tallerId,
            plantilla: ctx.plantilla,
            titulo: tituloDe(ctx),
            periodoDesde: ctx.desde,
            periodoHasta: ctx.hasta,
            contenidoMd: texto,
            datosJson: JSON.stringify({ ...resultado.datos, ...(errorGeneracion ? { parcial: true, errorGeneracion } : {}) }),
            tokensIn,
            tokensOut,
          },
        })
        informeId = informe.id

        if (cuerpo.conversacionId) {
          await db.aiMensaje.create({
            data: {
              conversacionId: cuerpo.conversacionId,
              rol: 'ASSISTANT',
              contenido: texto,
              tipoTarjeta: 'REPORTE',
              payloadJson: JSON.stringify({
                informeId,
                plantilla: ctx.plantilla,
                desde: cuerpo.desde,
                hasta: cuerpo.hasta,
                todosLosTalleres: cuerpo.todosTalleres,
                estado: errorGeneracion ? 'PARCIAL' : 'GENERADO',
              }),
              tokensIn,
              tokensOut,
            },
          })
          await db.aiConversacion.update({ where: { id: cuerpo.conversacionId }, data: { updatedAt: new Date() } })
        }

        await registrarLog({
          req,
          usuarioId: usuario.id,
          tallerId: ctx.tallerId,
          accion: 'INFORME_IA',
          entidad: 'AiInforme',
          entidadId: informe.id,
          resultado: 'OK',
          despues: { plantilla: ctx.plantilla, desde: cuerpo.desde, hasta: cuerpo.hasta, todosTalleres: cuerpo.todosTalleres, tokensIn, tokensOut, parcial: !!errorGeneracion },
        })
      }

      enviar({ tipo: 'fin', informeId, tokensIn, tokensOut, estadoLlamadas: estadoLlamadasIa(usuario.id) })
      if (abierto) {
        try {
          controller.close()
        } catch {
          /* ya cerrado por el cliente */
        }
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no', // sin buffering en proxies (Railway/nginx)
    },
  })
})
