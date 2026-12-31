// /api/ia/chat — enviar un mensaje al asistente (solo ADMIN).
// POST { mensaje, conversacionId?, tallerId? }:
//  1. Rate limit 30 llamadas IA/hora por usuario (plan §10).
//  2. Guarda el mensaje del usuario.
//  3. Enrutador de intención: ACCION (devuelve tarjeta con parámetros) o
//     RESPONDER (genera respuesta con historial y la guarda).
// Todo mensaje y respuesta queda persistido en AiMensaje (plan §4).
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { z } from 'zod'
import { enrutarIntencion, responder, tituloDe, ACCIONES_IA, proveedorConfigurado } from '@/lib/ia/chat'
import { limiteIaExcedido, registrarLlamadaIa, sumarTokensIa, estadoLlamadasIa } from '@/lib/ia/rate-limit-ia'

const bodySchema = z.object({
  mensaje: z.string().trim().min(1, 'El mensaje está vacío').max(4000),
  conversacionId: z.string().optional(),
  tallerId: z.string().nullable().optional(),
})

export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { mensaje, conversacionId, tallerId } = bodySchema.parse(await req.json())

  if (limiteIaExcedido(usuario.id)) {
    throw new ApiError(429, 'Límite de IA alcanzado (30 mensajes/hora). Espere un poco e intente de nuevo.')
  }

  // Conversación existente (propia) o nueva con el título del primer mensaje.
  let conversacion: { id: string; usuarioId: string; tallerId: string | null; titulo: string } | null = null
  if (conversacionId) {
    const existente = await db.aiConversacion.findUnique({ where: { id: conversacionId } })
    if (!existente) throw new ApiError(404, 'Conversación no encontrada')
    if (existente.usuarioId !== usuario.id) throw new ApiError(403, 'Conversación de otro usuario')
    conversacion = existente
  } else {
    conversacion = await db.aiConversacion.create({
      data: {
        usuarioId: usuario.id,
        tallerId: tallerId ?? null,
        titulo: tituloDe(mensaje),
      },
      select: { id: true, usuarioId: true, tallerId: true, titulo: true },
    })
  }

  await db.aiMensaje.create({
    data: {
      conversacionId: conversacion.id,
      rol: 'USER',
      contenido: mensaje,
    },
  })

  // Enrutar la intención (1ª llamada al proveedor — o el fallback sin
  // proveedor, que no gasta presupuesto: solo abre la tarjeta).
  const conProveedor = await proveedorConfigurado()
  if (conProveedor) registrarLlamadaIa(usuario.id)
  let intencion
  try {
    intencion = await enrutarIntencion(mensaje, tallerId ?? conversacion?.tallerId ?? null)
  } catch (e) {
    // Error del proveedor → mensaje útil, persistido como ASSISTANT (F3),
    // sin perder el mensaje del usuario.
    const msg = e instanceof Error ? e.message : 'Error del proveedor de IA'
    const disculpa = `No pude consultar al proveedor de IA en este momento (${msg}). Verifique la configuración en Configuración → IA (¿key válida? ¿créditos?) e intente de nuevo.`
    const asistente = await db.aiMensaje.create({
      data: { conversacionId: conversacion.id, rol: 'ASSISTANT', contenido: disculpa },
    })
    await db.aiConversacion.update({ where: { id: conversacion.id }, data: { updatedAt: new Date() } })
    return NextResponse.json(
      {
        conversacionId: conversacion.id,
        respuesta: { id: asistente.id, rol: 'ASSISTANT', contenido: disculpa },
        estadoLlamadas: estadoLlamadasIa(usuario.id),
      },
      { status: 200 } // ambos mensajes quedaron guardados; el problema es del proveedor
    )
  }

  // ACCION → tarjeta con parámetros (sin gastar la 2ª llamada).
  if (intencion.tipo === 'ACCION' && intencion.accion) {
    const accion = intencion.accion
    const def = ACCIONES_IA.find((a) => a.tipo === accion.tipo)
    const asistente = await db.aiMensaje.create({
      data: {
        conversacionId: conversacion.id,
        rol: 'ASSISTANT',
        contenido: `Voy a abrir la acción **${def?.titulo ?? accion.tipo}**. Complete los parámetros en la tarjeta.`,
        tipoTarjeta: accion.tipo,
        payloadJson: JSON.stringify({ parametros: accion.parametros ?? {}, estado: 'LISTA' }),
        accionJson: JSON.stringify(accion),
      },
    })
    await db.aiConversacion.update({
      where: { id: conversacion.id },
      data: { updatedAt: new Date() },
    })
    await registrarLog({
      req,
      usuarioId: usuario.id,
      accion: 'ACCION_IA',
      entidad: 'AiConversacion',
      entidadId: conversacion.id,
      resultado: 'OK',
      despues: { accion: accion.tipo, parametros: accion.parametros ?? {} },
    })
    return NextResponse.json({
      conversacionId: conversacion.id,
      respuesta: {
        id: asistente.id,
        rol: 'ASSISTANT',
        contenido: asistente.contenido,
        tipoTarjeta: asistente.tipoTarjeta,
        payload: { parametros: accion.parametros ?? {}, estado: 'LISTA' },
        accion,
      },
      estadoLlamadas: estadoLlamadasIa(usuario.id),
    })
  }

  // RESPONDER → generar respuesta con historial (2ª llamada).
  if (conProveedor) registrarLlamadaIa(usuario.id)
  const historial = await db.aiMensaje.findMany({
    where: { conversacionId: conversacion.id },
    orderBy: { createdAt: 'asc' },
    select: { rol: true, contenido: true },
  })
  let texto: string
  let tokensIn: number | undefined
  let tokensOut: number | undefined
  try {
    const r = await responder(
      historial.map((m) => ({ rol: m.rol === 'USER' ? 'user' : 'assistant', content: m.contenido })),
      tallerId ?? conversacion.tallerId ?? null
    )
    texto = r.texto
    tokensIn = r.tokensIn
    tokensOut = r.tokensOut
  } catch (e) {
    // Error del proveedor en la redacción → disculpa persistida (F3).
    const msg = e instanceof Error ? e.message : 'Error del proveedor de IA'
    texto = `No pude consultar al proveedor de IA en este momento (${msg}). Verifique la configuración en Configuración → IA (¿key válida? ¿créditos?) e intente de nuevo.`
  }
  if (tokensIn || tokensOut) sumarTokensIa(usuario.id, tokensIn ?? 0, tokensOut ?? 0)

  const asistente = await db.aiMensaje.create({
    data: {
      conversacionId: conversacion.id,
      rol: 'ASSISTANT',
      contenido: texto,
      tokensIn: tokensIn ?? null,
      tokensOut: tokensOut ?? null,
    },
  })
  await db.aiConversacion.update({
    where: { id: conversacion.id },
    data: { updatedAt: new Date() },
  })
  await registrarLog({
    req,
    usuarioId: usuario.id,
    accion: 'CHAT_IA',
    entidad: 'AiConversacion',
    entidadId: conversacion.id,
    resultado: 'OK',
    despues: { tokensIn, tokensOut },
  })

  return NextResponse.json({
    conversacionId: conversacion.id,
    respuesta: {
      id: asistente.id,
      rol: 'ASSISTANT',
      contenido: texto,
      tokensIn: tokensIn ?? null,
      tokensOut: tokensOut ?? null,
    },
    estadoLlamadas: estadoLlamadasIa(usuario.id),
  })
})
