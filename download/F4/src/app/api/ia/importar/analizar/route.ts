// /api/ia/importar/analizar — etapas 1 y 2 del pipeline (§8, solo ADMIN).
//
// POST multipart/form-data { archivo } | { texto }, tallerId
//   1. Parseo determinista (ExcelJS/PapaParse → grilla cruda).
//   2. UNA llamada IA de comprensión de estructura para TODAS las hojas
//      (≤5): fila de encabezados, campo de cada columna, filas a ignorar.
//      Fallback heurístico si el proveedor falla o devuelve basura.
//
// Respuesta: por hoja, la estructura detectada + una muestra de las
// primeras filas + la estimación de costo (§8.3) para que el usuario
// confirme ANTES de procesar. No se crea ningún lote aquí (se crea en
// /procesar, cuando el usuario confirma el mapeo).
import { NextResponse, type NextRequest } from 'next/server'
import { generateText } from 'ai'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { modeloActual } from '@/lib/ia/chat'
import { limiteIaExcedido, registrarLlamadaIa, sumarTokensIa } from '@/lib/ia/rate-limit-ia'
import { parsearFormulario, ErrorParseo, type Hoja } from '@/lib/ia/importar/parse'
import {
  promptEstructura,
  interpretarEstructura,
  estructuraHeuristica,
  aplicarEstructura,
  estimarLote,
  TAMANO_CHUNK,
} from '@/lib/ia/importar/pipeline'

/** Muestra legible de las primeras filas (para confirmar a ojo). */
function muestra(hoja: Hoja, n = 8): string[][] {
  return hoja.filas.slice(0, n).map((f) => f.map((c) => c ?? ''))
}

export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const form = await req.formData().catch(() => null)
  if (!form) throw new ApiError(400, 'Se esperaba multipart/form-data con el archivo o el texto')

  const taller = await requireTaller(req, usuario, (form.get('tallerId') as string) || null)

  // Etapa 1: parseo determinista (archivo o texto pegado/dictado en el chat).
  let parseado
  try {
    parseado = await parsearFormulario(form)
  } catch (e) {
    if (e instanceof ErrorParseo) throw new ApiError(e.status, e.message)
    throw e
  }

  if (limiteIaExcedido(usuario.id)) {
    throw new ApiError(429, 'Límite de IA alcanzado (30 llamadas/hora). Espere un poco e intente de nuevo.')
  }

  // Etapa 2: comprensión de la estructura (1 llamada para todas las hojas).
  let estructuraPorHoja: Map<string, ReturnType<typeof estructuraHeuristica>> | null = null
  let iaOk = false
  let iaNota: string | null = null
  try {
    const { model } = await modeloActual()
    registrarLlamadaIa(usuario.id)
    const { system, user } = promptEstructura(parseado.hojas)
    const { text, usage } = await generateText({
      model,
      system,
      prompt: user,
      maxOutputTokens: 1600,
      abortSignal: AbortSignal.timeout(60_000),
    })
    if (usage) sumarTokensIa(usuario.id, usage.inputTokens ?? 0, usage.outputTokens ?? 0)
    estructuraPorHoja = interpretarEstructura(text, parseado.hojas)
    if (estructuraPorHoja) iaOk = true
  } catch (e) {
    iaNota = e instanceof Error ? e.message : 'el proveedor no respondió'
  }

  // Fallback heurístico (por hoja) cuando la IA no está o no ayudó.
  const hojas = parseado.hojas.map((h) => {
    const estructura = estructuraPorHoja?.get(h.nombre) ?? estructuraHeuristica(h)
    const datos = aplicarEstructura(h, estructura)
    const tieneNombre = estructura.columnas.some((c) => c.campo === 'nombre')
    return {
      nombre: h.nombre,
      totalFilas: datos.length,
      estructura,
      muestra: muestra(h),
      tieneNombre,
      estimacion: estimarLote(datos.length),
    }
  })

  // Pregunta al usuario si ninguna hoja tiene columna de nombre (§8.2:
  // ante la ambigüedad, preguntar antes de continuar).
  const algunaConNombre = hojas.some((h) => h.tieneNombre && h.totalFilas > 0)

  await registrarLog({
    req,
    usuarioId: usuario.id,
    tallerId: taller.id,
    accion: 'IMPORTAR_IA',
    entidad: 'ImportacionLote',
    resultado: 'OK',
    despues: { fase: 'analizar', origen: parseado.origen, hojas: hojas.map((h) => ({ nombre: h.nombre, filas: h.totalFilas })), iaOk },
  })

  return NextResponse.json({
    origen: parseado.origen,
    avisos: parseado.avisos,
    iaOk,
    iaNota,
    chunk: TAMANO_CHUNK,
    hojas,
    ...(algunaConNombre
      ? {}
      : {
          ambigua: true,
          pregunta:
            'No encontré una columna de nombre de producto. ¿Cuál columna es el nombre? Ajuste el mapeo y continúe.',
        }),
  })
})
