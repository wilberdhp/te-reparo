// Núcleo conversacional del módulo IA (F2, plan docs/PLAN-MODULO-IA.md §4).
//  · systemPrompt(): identidad del asistente + catálogo de acciones + contexto
//    mínimo del negocio (nada de datos de clientes al modelo).
//  · enrutarIntencion(): llamada barata al mismo modelo que clasifica el
//    mensaje del usuario en RESPONDER (chat normal) o ACCION con parámetros
//    (disparar la tarjeta de informes/auditoría/importación).
//  · responder(): respuesta conversacional con el historial de la conversación.
import { generateText } from 'ai'
import { db } from '@/lib/db'
import { descifrar } from '@/lib/ia/cifrado'
import { crearModelo, type ProveedorIA } from '@/lib/ia/proveedores'

/** Acciones que el enrutador puede disparar (van activándose por fase). */
export const ACCIONES_IA = [
  {
    tipo: 'REPORTE',
    titulo: '📊 Reportes',
    disponible: true, // F3
    descripcion:
      'Informes con cifras exactas redactados por la IA: ventas del período, top productos, stock muerto, rentabilidad por categoría, garantías y devoluciones',
  },
  {
    tipo: 'IMPORTAR',
    titulo: '📥 Importar',
    disponible: true, // F4
    descripcion:
      'Carga masiva de productos desde Excel/CSV/TXT o texto pegado: la IA interpreta el archivo, completa lo que falta, empareja con el catálogo y usted revisa antes de confirmar',
  },
  { tipo: 'AUDITORIA', titulo: '🧹 Auditoría', disponible: false, descripcion: 'Análisis de inventario (F5)' },
] as const

export type TipoAccionIA = (typeof ACCIONES_IA)[number]['tipo']

export interface Intencion {
  tipo: 'RESPONDER' | 'ACCION'
  accion?: { tipo: TipoAccionIA; parametros?: Record<string, string> }
}

/** Contexto del negocio para el system prompt: agregados, nunca datos crudos. */
export async function contextoNegocio(tallerId: string | null): Promise<string> {
  const [talleres, productos, ventasHoy] = await Promise.all([
    db.taller.findMany({ select: { nombre: true, activo: true } }),
    db.producto.count(),
    db.venta.count({ where: { fecha: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } }),
  ])
  const taller = tallerId ? (await db.taller.findUnique({ where: { id: tallerId }, select: { nombre: true } }))?.nombre : null
  return [
    'Contexto del negocio (Te Reparo, gestión de talleres de reparación en Cuba):',
    `- Talleres: ${talleres.map((t) => t.nombre + (t.activo ? '' : ' (inactivo)')).join(', ')}`,
    `- Taller activo del usuario: ${taller ?? 'todos'}`,
    `- Productos en el catálogo: ${productos}`,
    `- Ventas de hoy: ${ventasHoy}`,
    'Monedas: CUP, USD, EUR (tasas configurables). Roles: ADMIN (dueño), VENDEDOR y VENDEDOR_ONLINE.',
  ].join('\n')
}

/** System prompt del asistente. */
export async function systemPrompt(tallerId: string | null): Promise<string> {
  const acciones = ACCIONES_IA.map((a) => `- ${a.titulo}: ${a.descripcion}${a.disponible ? '' : ' — AÚN NO DISPONIBLE, discúlpate y di que llegará en una próxima actualización'}`).join('\n')
  return `Eres el asistente de inteligencia artificial de "Te Reparo", integrado en la aplicación de gestión del negocio. Hablas español cubano sobrio y profesional, claro y directo, sin tecnicismos innecesarios. Respondes en markdown simple (negritas, listas, algún emoji con moderación).

${await contextoNegocio(tallerId)}

Lo que puedes hacer:
${acciones}

Reglas:
- Solo atiendes al ADMIN dueño del negocio. Sé útil, proactivo y honesto.
- Si piden cifras o análisis del negocio (ventas, productos, inventario, garantías), ofrece el informe: pueden pedirlo aquí mismo («dame el informe de ventas de este mes») y se abrirá la tarjeta de 📊 Reportes con 5 plantillas: ventas del período, top productos, stock muerto, rentabilidad por categoría y garantías/devoluciones.
- Si quieren cargar productos en lote (un Excel/CSV con cientos o miles de filas, o una lista pegada), ofrece la acción 📥 Importar: adjuntan el archivo o pegan el texto, la IA interpreta las columnas, completa campos mirando el catálogo y se abre una previsualización para revisar y confirmar. Nada se guarda sin su confirmación.
- Si piden algo de lo que no dispones aún (auditar inventario), explícalo con naturalidad y sugiere la alternativa más cercana dentro de la app (menús: Panel, Punto de venta, Inventario, Ventas, Clientes, Devoluciones, Garantías, Liquidaciones, Configuración, Auditoría de registros).
- No inventes cifras del negocio: usa solo el contexto anterior o lo que el usuario te diga.
- No solicites ni comentes contraseñas, API keys ni datos personales de clientes.
- Sé breve: respuestas de 2-4 frases salvo que pidan detalle.`
}

/** Resuelve proveedor/key/modelo desde AiConfig (lanza 503 si no está lista). */
export async function modeloActual(): Promise<{ model: ReturnType<typeof crearModelo>; proveedor: ProveedorIA }> {
  const config = await db.aiConfig.findUnique({ where: { id: 'unico' } })
  if (!config || !config.activo) {
    throw new Error('El módulo IA no está configurado: configure el proveedor en Configuración → IA')
  }
  let apiKey: string
  try {
    apiKey = descifrar(config.apiKeyCifrada)
  } catch {
    throw new Error('No se pudo descifrar la API Key guardada: reintrodúzcala en Configuración → IA')
  }
  return { model: crearModelo(config.proveedor as ProveedorIA, apiKey, config.modeloPrincipal), proveedor: config.proveedor as ProveedorIA }
}

/**
 * Enrutador de intención (§4): clasifica el mensaje del usuario.
 * ACCION → dispara una tarjeta con parámetros; RESPONDER → chat normal.
 * La lista de acciones disponibles se inyecta para que el modelo no
 * invente acciones de fases futuras.
 */
export async function enrutarIntencion(mensaje: string, tallerId: string | null): Promise<Intencion> {
  const { model } = await modeloActual()
  const disponibles = ACCIONES_IA.filter((a) => a.disponible)
  const catalogo = disponibles.length
    ? disponibles.map((a) => `${a.tipo} (${a.titulo})`).join(' | ')
    : 'NINGUNA (todas las acciones llegarán en próximas actualizaciones)'
  const { text } = await generateText({
    model,
    prompt: `Clasifica la intención del mensaje del usuario de la app Te Reparo.

Acciones disponibles ahora mismo: ${catalogo}

Responde SOLO con JSON, sin markdown ni explicaciones:
- {"tipo":"RESPONDER"} si es conversación: saludar, preguntar qué sabes hacer, dudas de uso de la app, agradecer, charla general.
- {"tipo":"ACCION","accion":{"tipo":"<de la lista>","parametros":{"clave":"valor"}}} si pide explícitamente ejecutar una acción disponible.
  Para REPORTE incluye en parametros la plantilla si la nombra (ventas | top productos | stock muerto | rentabilidad | garantías) y el periodo en lenguaje natural si lo menciona. Ejemplos: "hazme el informe de ventas de diciembre" → REPORTE {"plantilla":"ventas","periodo":"diciembre"}; "qué productos tienen el stock muerto" → REPORTE {"plantilla":"stock muerto"}; "dame un informe" → REPORTE {}.
  Para IMPORTAR no extraigas listas de productos del mensaje: solo abre la acción. Ejemplos: "quiero importar productos" / "tengo un excel de inventario" / "pásame esto al inventario" → IMPORTAR {"texto":"<el mensaje completo si trae una lista de productos, si no vacío>"}.

Mensaje del usuario: "${mensaje.replace(/"/g, '\\"').slice(0, 500)}"
Taller activo: ${tallerId ?? 'todos'}`,
    maxOutputTokens: 120,
    abortSignal: AbortSignal.timeout(15_000),
  })
  try {
    const json = JSON.parse(text.replace(/```json|```/g, '').trim()) as Intencion
    if (json.tipo === 'ACCION' && json.accion?.tipo) {
      // Solo acciones realmente disponibles; el resto degrada a RESPONDER.
      if (!ACCIONES_IA.some((a) => a.tipo === json.accion?.tipo && a.disponible)) {
        return { tipo: 'RESPONDER' }
      }
      return { tipo: 'ACCION', accion: { tipo: json.accion.tipo, parametros: json.accion.parametros ?? {} } }
    }
    return { tipo: 'RESPONDER' }
  } catch {
    return { tipo: 'RESPONDER' } // ante JSON malformado, chat normal
  }
}

/** Respuesta conversacional con historial (los últimos N mensajes como contexto). */
export async function responder(
  historial: Array<{ rol: 'user' | 'assistant'; content: string }>,
  tallerId: string | null,
  maxMensajes = 12
): Promise<{ texto: string; tokensIn?: number; tokensOut?: number }> {
  const { model } = await modeloActual()
  const recortado: Array<{ role: 'user' | 'assistant'; content: string }> = historial
    .slice(-maxMensajes)
    .map((m) => ({ role: m.rol, content: m.content }))
  const { text, usage } = await generateText({
    model,
    system: await systemPrompt(tallerId),
    messages: recortado,
    maxOutputTokens: 900,
    abortSignal: AbortSignal.timeout(45_000),
  })
  return { texto: text, tokensIn: usage?.inputTokens, tokensOut: usage?.outputTokens }
}

/** Título corto de conversación a partir del primer mensaje. */
export function tituloDe(mensaje: string): string {
  const limpio = mensaje.replace(/\s+/g, ' ').trim()
  return limpio.length <= 60 ? limpio : `${limpio.slice(0, 57)}…`
}
