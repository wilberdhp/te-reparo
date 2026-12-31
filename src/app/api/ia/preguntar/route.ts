// /api/ia/preguntar — la pregunta libre de F6 (plan §6 Fase 2), solo ADMIN.
// POST { pregunta, tallerId?, todosTalleres?, conversacionId? }
//
// Flujo (todo queda persistido y auditado):
//  1. Rate limit general de IA (cada llamada al proveedor cuenta: 1 por
//     generación de SQL —más reintentos— y 1 por la redacción final).
//  2. Genera el SQL con el modelo (hasta 3 intentos: el validador y los
//     errores de Postgres vuelven al modelo como feedback para que se
//     corrija solo; si no logra, tarjeta FALLO con el motivo, NADA se
//     ejecuta sin pasar la aduana).
//  3. Ejecuta con el rol de solo lectura (statement_timeout 8 s).
//  4. Redacta la respuesta EN STREAMING (NDJSON: meta → chunks → fin).
//  5. Persiste: AiMensaje (tarjeta PREGUNTA en la conversación) y
//     AiInforme tipo LIBRE si hay texto; registrarLog con SQL y vía.
//
// Eventos NDJSON:
//   {"tipo":"meta", pregunta, sql, columnas, totalFilas, duracionMs, via, filas}
//   {"tipo":"chunk","texto":…} · {"tipo":"error","mensaje":…}
//   {"tipo":"fin", mensajeId, informeId, tokensIn, tokensOut, estadoLlamadas}
import { NextResponse, type NextRequest } from 'next/server'
import { generateText, streamText } from 'ai'
import { z } from 'zod'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { modeloActual } from '@/lib/ia/chat'
import { limiteIaExcedido, registrarLlamadaIa, sumarTokensIa, estadoLlamadasIa } from '@/lib/ia/rate-limit-ia'
import {
  promptSqlSystem,
  promptSqlUser,
  promptRedaccion,
  extraerSql,
  validarSql,
  ejecutarConsulta,
  tituloDePregunta,
  type AlcancePregunta,
  type ResultadoConsulta,
} from '@/lib/ia/pregunta'

const bodySchema = z.object({
  pregunta: z.string().trim().min(3, 'Escriba la pregunta (mínimo 3 caracteres)').max(500),
  tallerId: z.string().nullable().optional(),
  todosTalleres: z.boolean().optional().default(false),
  conversacionId: z.string().optional(),
})

const MAX_INTENTOS = 3
/** Filas que viajan en la tarjeta (el prompt de redacción lleva hasta 50). */
const FILAS_TARJETA = 15

export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const cuerpo = bodySchema.parse(await req.json())

  // Conversación destino (propia) si la pregunta se hizo desde el chat.
  if (cuerpo.conversacionId) {
    const conversacion = await db.aiConversacion.findUnique({ where: { id: cuerpo.conversacionId } })
    if (!conversacion) throw new ApiError(404, 'Conversación no encontrada')
    if (conversacion.usuarioId !== usuario.id) throw new ApiError(403, 'Conversación de otro usuario')
  }

  if (limiteIaExcedido(usuario.id)) {
    throw new ApiError(429, 'Límite de IA alcanzado (30 llamadas/hora). Espere un poco e intente de nuevo.')
  }

  // Alcance: taller activo (tallerId forzado en el SQL) o todos los talleres.
  // Antes del proveedor: los errores de entrada (400/404) no deben quedar
  // tapados por el 503 de configuración.
  let alcance: AlcancePregunta
  if (cuerpo.todosTalleres) {
    alcance = { tallerId: null, nombreTaller: 'todos los talleres' }
  } else {
    const taller = await requireTaller(req, usuario, cuerpo.tallerId)
    alcance = { tallerId: taller.id, nombreTaller: taller.nombre }
  }

  // Proveedor (la pregunta libre necesita IA sí o sí: genera el SQL).
  let model: Awaited<ReturnType<typeof modeloActual>>['model']
  try {
    ;({ model } = await modeloActual())
  } catch (e) {
    throw new ApiError(503, e instanceof Error ? e.message : 'IA no configurada')
  }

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

      // ---------------------------------------------------------
      // 1-2. Generación del SQL con reintentos (feedback del validador
      //     y de Postgres); nada se ejecuta sin pasar la aduana.
      // ---------------------------------------------------------
      let sql = ''
      let consulta: ResultadoConsulta | null = null
      let errorFinal: string | null = null
      let tokensSqlIn = 0
      let tokensSqlOut = 0
      const system = promptSqlSystem(alcance)
      let ultimoSql = ''
      let ultimoError = ''

      for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
        if (limiteIaExcedido(usuario.id)) {
          errorFinal = 'Se agotó el límite de IA de esta hora durante los reintentos'
          break
        }
        registrarLlamadaIa(usuario.id)
        let feedback = ''
        if (intento > 1) {
          const anterior = extraerSql(ultimoSql)
          feedback = `\n\nINTENTO ANTERIOR RECHAZADO. Su SQL:\n${anterior.slice(0, 800)}\nMotivo del rechazo: ${ultimoError}\nCorrija SOLO eso y devuelva el SQL completo de nuevo.`
        }
        let texto = ''
        try {
          const r = await generateText({
            model,
            system,
            prompt: promptSqlUser(cuerpo.pregunta) + feedback,
            maxOutputTokens: 700,
            abortSignal: AbortSignal.timeout(30_000),
          })
          texto = r.text
          tokensSqlIn += r.usage?.inputTokens ?? 0
          tokensSqlOut += r.usage?.outputTokens ?? 0
        } catch (e) {
          ultimoError = e instanceof Error ? e.message : 'Error del proveedor'
          ultimoSql = ''
          errorFinal = `El proveedor de IA falló al generar la consulta: ${ultimoError}`
          break // error de red/proveedor: reintentar no ayuda
        }
        ultimoSql = texto
        const v = validarSql(extraerSql(texto), alcance)
        if (v.ok) {
          sql = v.sql
          // 3. Ejecutar con el rol de solo lectura.
          try {
            consulta = await ejecutarConsulta(sql)
            errorFinal = null
            break
          } catch (e) {
            ultimoError = `Postgres rechazó la consulta: ${e instanceof Error ? e.message : String(e)}`
            continue // el error de BD es feedback para el siguiente intento
          }
        }
        ultimoError = v.error ?? 'SQL inválido'
      }

      if (!consulta) {
        // Tarjeta FALLO persistida: el mensaje del usuario no se pierde.
        const motivo = errorFinal ?? ultimoError ?? 'No se pudo generar una consulta válida'
        if (cuerpo.conversacionId) {
          await db.aiMensaje.create({
            data: {
              conversacionId: cuerpo.conversacionId,
              rol: 'ASSISTANT',
              contenido: `No pude consultar los datos: ${motivo}`,
              tipoTarjeta: 'PREGUNTA',
              payloadJson: JSON.stringify({
                estado: 'FALLO',
                pregunta: cuerpo.pregunta,
                error: motivo,
              }),
              tokensIn: tokensSqlIn || null,
              tokensOut: tokensSqlOut || null,
            },
          })
          await db.aiConversacion.update({ where: { id: cuerpo.conversacionId }, data: { updatedAt: new Date() } })
        }
        await registrarLog({
          req,
          usuarioId: usuario.id,
          tallerId: alcance.tallerId,
          accion: 'PREGUNTA_IA',
          entidad: 'AiConversacion',
          entidadId: cuerpo.conversacionId ?? null,
          resultado: 'DENEGADO',
          despues: { pregunta: cuerpo.pregunta, error: motivo },
        })
        enviar({ tipo: 'error', mensaje: motivo })
        enviar({ tipo: 'fin', mensajeId: null, informeId: null, estadoLlamadas: estadoLlamadasIa(usuario.id) })
        if (abierto) {
          try {
            controller.close()
          } catch {
            /* ya cerrado */
          }
        }
        return
      }

      // La consulta respondió: tarjeta con SQL + resultados para la UI.
      enviar({
        tipo: 'meta',
        pregunta: cuerpo.pregunta,
        sql,
        columnas: consulta.columnas,
        totalFilas: consulta.totalFilas,
        duracionMs: consulta.duracionMs,
        via: consulta.via,
        filas: consulta.filas.slice(0, FILAS_TARJETA),
      })

      // ---------------------------------------------------------
      // 4. Redacción de la respuesta (streaming).
      // ---------------------------------------------------------
      if (limiteIaExcedido(usuario.id)) {
        // Sin presupuesto para redactar: los resultados crudos quedan en la
        // tarjeta (mejor que perder la consulta ya pagada).
        const contenido = `La consulta se ejecutó (${consulta.totalFilas} filas) pero se agotó el límite de IA de esta hora para redactar la respuesta. Los resultados están en la tabla de arriba; inténtelo de nuevo más tarde para el análisis.`
        await persistirRespuesta({
          req,
          usuario,
          conversacionId: cuerpo.conversacionId,
          alcance,
          pregunta: cuerpo.pregunta,
          sql,
          consulta,
          texto: contenido,
          tokensIn: tokensSqlIn,
          tokensOut: tokensSqlOut,
          parcial: true,
        })
        enviar({ tipo: 'chunk', texto: contenido })
        enviar({ tipo: 'fin', mensajeId: null, informeId: null, estadoLlamadas: estadoLlamadasIa(usuario.id) })
        if (abierto) {
          try {
            controller.close()
          } catch {
            /* ya cerrado */
          }
        }
        return
      }

      registrarLlamadaIa(usuario.id)
      const { system: sysR, user: userR } = promptRedaccion(cuerpo.pregunta, consulta, alcance)
      const redaccion = streamText({
        model,
        system: sysR,
        prompt: userR,
        maxOutputTokens: 1500,
        abortSignal: AbortSignal.timeout(90_000),
      })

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

      let tokensIn: number | null = tokensSqlIn
      let tokensOut: number | null = tokensSqlOut
      try {
        const usage = await redaccion.usage
        tokensIn = (usage?.inputTokens ?? 0) + tokensSqlIn
        tokensOut = (usage?.outputTokens ?? 0) + tokensSqlOut
      } catch {
        /* sin datos de uso */
      }
      if (tokensIn || tokensOut) sumarTokensIa(usuario.id, tokensIn ?? 0, tokensOut ?? 0)

      // 5. Persistencia: tarjeta en la conversación + informe LIBRE.
      const ids = await persistirRespuesta({
        req,
        usuario,
        conversacionId: cuerpo.conversacionId,
        alcance,
        pregunta: cuerpo.pregunta,
        sql,
        consulta,
        texto:
          texto.trim().length > 0
            ? texto
            : 'La consulta se ejecutó correctamente pero la redacción quedó vacía. Revise la tabla de resultados.',
        tokensIn,
        tokensOut,
        parcial: !!errorGeneracion,
      })

      enviar({
        tipo: 'fin',
        mensajeId: ids.mensajeId,
        informeId: ids.informeId,
        tokensIn,
        tokensOut,
        estadoLlamadas: estadoLlamadasIa(usuario.id),
      })
      if (abierto) {
        try {
          controller.close()
        } catch {
          /* ya cerrado */
        }
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  })
})

/** Persiste tarjeta PREGUNTA + informe LIBRE y registra la auditoría. */
async function persistirRespuesta(args: {
  req: NextRequest
  usuario: { id: string }
  conversacionId?: string
  alcance: AlcancePregunta
  pregunta: string
  sql: string
  consulta: ResultadoConsulta
  texto: string
  tokensIn: number | null
  tokensOut: number | null
  parcial: boolean
}): Promise<{ mensajeId: string | null; informeId: string | null }> {
  const payload = {
    estado: args.parcial ? 'PARCIAL' : 'RESPONDIDA',
    pregunta: args.pregunta,
    sql: args.sql,
    columnas: args.consulta.columnas,
    totalFilas: args.consulta.totalFilas,
    duracionMs: args.consulta.duracionMs,
    via: args.consulta.via,
    filas: args.consulta.filas.slice(0, FILAS_TARJETA),
  }

  const informe = await db.aiInforme.create({
    data: {
      usuarioId: args.usuario.id,
      tallerId: args.alcance.tallerId,
      tipo: 'LIBRE',
      plantilla: 'LIBRE',
      titulo: tituloDePregunta(args.pregunta),
      pregunta: args.pregunta,
      periodoDesde: new Date(), // las preguntas puntuales no tienen período civil
      periodoHasta: new Date(),
      contenidoMd: args.texto,
      datosJson: JSON.stringify({
        sql: args.sql,
        via: args.consulta.via,
        totalFilas: args.consulta.totalFilas,
        duracionMs: args.consulta.duracionMs,
        columnas: args.consulta.columnas,
      }),
      tokensIn: args.tokensIn,
      tokensOut: args.tokensOut,
    },
  })
  const informeId = informe.id

  let mensajeId: string | null = null
  if (args.conversacionId) {
    const mensaje = await db.aiMensaje.create({
      data: {
        conversacionId: args.conversacionId,
        rol: 'ASSISTANT',
        contenido: args.texto,
        tipoTarjeta: 'PREGUNTA',
        payloadJson: JSON.stringify({ ...payload, informeId }),
        tokensIn: args.tokensIn,
        tokensOut: args.tokensOut,
      },
    })
    mensajeId = mensaje.id
    await db.aiConversacion.update({ where: { id: args.conversacionId }, data: { updatedAt: new Date() } })
  }

  await registrarLog({
    req: args.req,
    usuarioId: args.usuario.id,
    tallerId: args.alcance.tallerId,
    accion: 'PREGUNTA_IA',
    entidad: 'AiInforme',
    entidadId: informeId,
    resultado: 'OK',
    despues: {
      pregunta: args.pregunta,
      via: args.consulta.via,
      totalFilas: args.consulta.totalFilas,
      duracionMs: args.consulta.duracionMs,
      tokensIn: args.tokensIn,
      tokensOut: args.tokensOut,
      parcial: args.parcial,
    },
  })
  return { mensajeId, informeId }
}
