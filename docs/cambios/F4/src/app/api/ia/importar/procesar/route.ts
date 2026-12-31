// /api/ia/importar/procesar — etapas 3 a 6 del pipeline (§8, solo ADMIN).
//
// POST multipart/form-data { archivo | texto, estructura, hoja, tallerId, conversacionId? }
// Respuesta NDJSON en streaming:
//   {"tipo":"meta","loteId","totalFilas","chunksTotal",…}
//   {"tipo":"progreso","chunk":n,"filasHechas",…}   — tras cada chunk de 50
//   {"tipo":"fin","loteId","resumen","estado":"BORRADOR|ERROR|CANCELADO"}
//
// Por chunk: enriquecimiento IA (reintento + fallback mecánico) → validación
// Zod → emparejamiento en cascada (código → barras → difuso → nuevo, con
// estado intra-archivo entre chunks) → avisos de precio anómalo → persistencia
// inmediata de las filas (createMany por chunk) y progreso del lote.
//
// Si el cliente se desconecta o cancela: se deja de gastar IA, el lote queda
// ERROR «cancelado» con las filas ya procesadas persistidas. Al terminar
// bien: lote BORRADOR + tarjeta en la conversación + auditoría.
import type { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { modeloActual } from '@/lib/ia/chat'
import { registrarLlamadasImportacion, puedeImportar, sumarTokensIa } from '@/lib/ia/rate-limit-ia'
import { parsearFormulario, ErrorParseo } from '@/lib/ia/importar/parse'
import {
  estructuraSchema,
  aplicarEstructura,
  cargarCatalogo,
  enriquecerChunk,
  validarFila,
  emparejarFila,
  nuevoEmparejamiento,
  estadisticasCategoria,
  avisarPrecioAnomalo,
  resumenFilas,
  TAMANO_CHUNK,
  type FilaTrabajo,
} from '@/lib/ia/importar/pipeline'
import { tasasVigentes } from '@/lib/ajustes'

export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const form = await req.formData().catch(() => null)
  if (!form) throw new ApiError(400, 'Se esperaba multipart/form-data')

  const taller = await requireTaller(req, usuario, (form.get('tallerId') as string) || null)
  const conversacionId = (form.get('conversacionId') as string) || null
  if (conversacionId) {
    const conversacion = await db.aiConversacion.findUnique({ where: { id: conversacionId } })
    if (!conversacion) throw new ApiError(404, 'Conversación no encontrada')
    if (conversacion.usuarioId !== usuario.id) throw new ApiError(403, 'Conversación de otro usuario')
  }

  // Estructura confirmada por el usuario (viene de /analizar, editable).
  let estructuraCruda: unknown
  try {
    estructuraCruda = JSON.parse(String(form.get('estructura') ?? ''))
  } catch {
    throw new ApiError(400, 'El mapeo de columnas llegó corrupto: analice el archivo de nuevo')
  }
  const estructura = estructuraSchema.parse(estructuraCruda)
  if (!estructura.columnas.some((c) => c.campo === 'nombre')) {
    throw new ApiError(400, 'El mapeo no tiene ninguna columna de nombre: elija qué columna es el nombre del producto')
  }
  const estructuraHoja = {
    filaEncabezados: estructura.filaEncabezados,
    columnas: estructura.columnas.map((c) => ({ ...c, titulo: c.titulo ?? null })),
    filasIgnorar: estructura.filasIgnorar ?? [],
    notas: estructura.notas,
  }

  // Etapa 1 otra vez (determinista): mismo archivo → misma grilla.
  let parseado
  try {
    parseado = await parsearFormulario(form)
  } catch (e) {
    if (e instanceof ErrorParseo) throw new ApiError(e.status, e.message)
    throw e
  }
  const nombreHoja = String(form.get('hoja') ?? '')
  const hoja = parseado.hojas.find((h) => h.nombre === nombreHoja)
  if (!hoja) throw new ApiError(400, `La hoja «${nombreHoja}» no está en el archivo. Analícelo de nuevo.`)

  const filasCrudas = aplicarEstructura(hoja, estructuraHoja)
  if (filasCrudas.length === 0) throw new ApiError(400, 'La hoja no tiene filas de datos con este mapeo')

  // Presupuesto de importación ANTES de gastar (§8.3): 1 llamada por chunk.
  const chunksTotal = Math.max(1, Math.ceil(filasCrudas.length / TAMANO_CHUNK))
  const presupuesto = puedeImportar(usuario.id, chunksTotal)
  if (!presupuesto.ok) {
    throw new ApiError(429, `Presupuesto de importación insuficiente: necesita ${chunksTotal} llamadas y le quedan ${presupuesto.restantes} esta hora. Espere o parta el archivo en lotes más pequeños.`)
  }

  // Proveedor configurado (503 útil si no, antes de crear el lote).
  let model: Awaited<ReturnType<typeof modeloActual>>['model']
  try {
    ;({ model } = await modeloActual())
  } catch (e) {
    throw new ApiError(503, e instanceof Error ? e.message : 'IA no configurada')
  }

  // Catálogo del taller + tasas (una sola carga para todo el lote).
  const [catalogo, tasas] = await Promise.all([cargarCatalogo(taller.id), tasasVigentes()])
  const stats = estadisticasCategoria(catalogo.indice, tasas)
  const emparejamiento = nuevoEmparejamiento(catalogo.indice.todos)

  const lote = await db.importacionLote.create({
    data: {
      tallerId: taller.id,
      usuarioId: usuario.id,
      conversacionId,
      origen: parseado.origen,
      estado: 'ANALIZANDO',
      estructuraJson: JSON.stringify({ hoja: hoja.nombre, ...estructuraHoja }),
      totalFilas: filasCrudas.length,
      chunksTotal,
      chunksHechos: 0,
    },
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
          abierto = false
        }
      }

      enviar({
        tipo: 'meta',
        loteId: lote.id,
        totalFilas: filasCrudas.length,
        chunksTotal,
        chunk: TAMANO_CHUNK,
        origen: parseado.origen,
        hoja: hoja.nombre,
      })

      const todas: FilaTrabajo[] = []
      let llamadas = 0
      let tokensIn = 0
      let tokensOut = 0
      let cancelado = false
      let errorFatal: string | null = null

      try {
        for (let c = 0; c < chunksTotal; c++) {
          if (req.signal.aborted) {
            cancelado = true
            break
          }
          const bloque = filasCrudas.slice(c * TAMANO_CHUNK, (c + 1) * TAMANO_CHUNK)
          const r = await enriquecerChunk(model, bloque, catalogo)
          llamadas += 1 // se cobra el chunk (el reintento interno es parte del mismo)
          registrarLlamadasImportacion(usuario.id, 1)
          tokensIn += r.tokensIn
          tokensOut += r.tokensOut

          // Etapas 4-6 por fila del chunk.
          for (const f of r.filas) {
            const error = validarFila(f.datos!)
            if (error) {
              f.estado = 'ERROR'
              f.error = error
              f.incluida = false
            }
            emparejarFila(f, emparejamiento, catalogo.indice)
            if (f.estado !== 'ERROR') avisarPrecioAnomalo(f, stats, tasas, catalogo.indice)
            todas.push(f)
          }

          // Persistencia inmediata del chunk (se puede reanudar la revisión
          // aunque el stream se corte después).
          await db.importacionFila.createMany({
            data: r.filas.map((f) => ({
              loteId: lote.id,
              numero: f.numero,
              estado: f.estado,
              productoId: f.productoId,
              confianza: f.confianza === null ? null : f.confianza,
              datosJson: JSON.stringify({ ...f.datos, presentes: f.datos!.presentes, avisos: f.datos!.avisos }),
              origenJson: JSON.stringify(f.crudo),
              camposIaJson: f.camposIa && Object.keys(f.camposIa).length > 0 ? JSON.stringify(f.camposIa) : null,
              error: f.error,
              incluida: f.incluida,
            })),
          })
          await db.importacionLote.update({ where: { id: lote.id }, data: { chunksHechos: c + 1 } })

          const parcial = resumenFilas(todas, llamadas, tokensIn, tokensOut)
          enviar({
            tipo: 'progreso',
            chunk: c + 1,
            chunksTotal,
            filasHechas: todas.length,
            nuevas: parcial.nuevos,
            actualizan: parcial.actualizan,
            duplicados: parcial.duplicados,
            errores: parcial.errores,
            conIa: parcial.conIa,
          })
        }
      } catch (e) {
        errorFatal = e instanceof Error ? e.message : 'Error durante el procesamiento'
      }

      if (tokensIn || tokensOut) sumarTokensIa(usuario.id, tokensIn, tokensOut)

      const resumen = resumenFilas(todas, llamadas, tokensIn, tokensOut)
      const estadoFinal = cancelado ? 'ERROR' : errorFatal ? 'ERROR' : 'BORRADOR'
      if (cancelado && todas.length === 0) {
        // nada procesado: el lote no sirve para nada, se marca y listo
        await db.importacionLote.update({
          where: { id: lote.id },
          data: { estado: 'ERROR', resumenJson: JSON.stringify({ ...resumen, cancelado: true, error: 'Cancelado antes de procesar el primer bloque' }) },
        })
      } else {
        await db.importacionLote.update({
          where: { id: lote.id },
          data: {
            estado: estadoFinal,
            resumenJson: JSON.stringify({
              ...resumen,
              ...(cancelado ? { cancelado: true, error: 'Cancelado por el usuario' } : {}),
              ...(errorFatal && !cancelado ? { error: errorFatal } : {}),
            }),
          },
        })
      }

      // Tarjeta en la conversación + auditoría (aunque el cliente ya no escuche).
      if (conversacionId) {
        await db.aiMensaje.create({
          data: {
            conversacionId,
            rol: 'ASSISTANT',
            contenido: cancelado || errorFatal ? 'La importación quedó incompleta.' : 'Importación lista para revisar.',
            tipoTarjeta: 'IMPORTAR',
            payloadJson: JSON.stringify({
              estado: cancelado || errorFatal ? 'FALLO' : 'REVISION',
              loteId: lote.id,
              origen: parseado.origen,
              totalFilas: resumen.total,
              resumen,
            }),
          },
        })
        await db.aiConversacion.update({ where: { id: conversacionId }, data: { updatedAt: new Date() } })
      }
      await registrarLog({
        req,
        usuarioId: usuario.id,
        tallerId: taller.id,
        accion: 'IMPORTAR_IA',
        entidad: 'ImportacionLote',
        entidadId: lote.id,
        resultado: 'OK',
        despues: { fase: 'procesar', filas: resumen.total, llamadas, tokensIn, tokensOut, estado: estadoFinal },
      })

      enviar({
        tipo: 'fin',
        loteId: lote.id,
        estado: cancelado ? 'CANCELADO' : errorFatal ? 'ERROR' : 'BORRADOR',
        resumen,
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
