// Adaptador unificado de proveedores de IA (plan docs/PLAN-MODULO-IA.md §3).
// Una sola interfaz para OPENAI | GEMINI | ANTHROPIC usando AI SDK:
//  · listarModelos(): catálogo en vivo de la API del proveedor (lo que esa
//    API Key puede usar), con lista curada de respaldo si el endpoint falla.
//  · probarConexion(): llamada mínima que valida la key y mide latencia.
// Los modelos se etiquetan por costo (ECONOMICO/PREMIUM) para que la UI
// pueda orientar; el default es siempre el económico.
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createAnthropic } from '@ai-sdk/anthropic'
import { generateText, type LanguageModel } from 'ai'
import { ApiError } from '@/lib/http'

export const PROVEEDORES_IA = ['OPENAI', 'GEMINI', 'ANTHROPIC'] as const
export type ProveedorIA = (typeof PROVEEDORES_IA)[number]

export const ETIQUETAS_PROVEEDOR: Record<ProveedorIA, string> = {
  OPENAI: 'OpenAI',
  GEMINI: 'Google Gemini',
  ANTHROPIC: 'Anthropic (Claude)',
}

/** Costo orientativo: ECONOMICO es el default para todo. */
export type EtiquetaCosto = 'ECONOMICO' | 'PREMIUM'

export interface ModeloIA {
  id: string
  nombre: string
  costo: EtiquetaCosto
}

export interface ResultadoPrueba {
  ok: boolean
  latenciaMs: number
  mensaje: string
}

/** Listas curadas de respaldo (si el endpoint de modelos del proveedor falla). */
const MODELOS_FALLBACK: Record<ProveedorIA, ModeloIA[]> = {
  OPENAI: [
    { id: 'gpt-4o-mini', nombre: 'GPT-4o mini', costo: 'ECONOMICO' },
    { id: 'gpt-4o', nombre: 'GPT-4o', costo: 'PREMIUM' },
  ],
  GEMINI: [
    { id: 'gemini-2.0-flash', nombre: 'Gemini 2.0 Flash', costo: 'ECONOMICO' },
    { id: 'gemini-2.5-pro', nombre: 'Gemini 2.5 Pro', costo: 'PREMIUM' },
  ],
  ANTHROPIC: [
    { id: 'claude-3-5-haiku-latest', nombre: 'Claude 3.5 Haiku', costo: 'ECONOMICO' },
    { id: 'claude-3-5-sonnet-latest', nombre: 'Claude 3.5 Sonnet', costo: 'PREMIUM' },
  ],
}

/** Modelo económico por defecto de cada proveedor. */
export const MODELO_DEFAULT: Record<ProveedorIA, string> = {
  OPENAI: 'gpt-4o-mini',
  GEMINI: 'gemini-2.0-flash',
  ANTHROPIC: 'claude-3-5-haiku-latest',
}

/** Palabras que indican modelo premium (heurística simple para etiquetar). */
function etiquetarCosto(id: string): EtiquetaCosto {
  const premium = /(^|[-_])(gpt-4o$|gpt-4\.|o[134]|pro|sonnet|opus)/i.test(id)
  return premium ? 'PREMIUM' : 'ECONOMICO'
}

function nombreLegible(proveedor: ProveedorIA, id: string): string {
  if (proveedor === 'OPENAI') return id
  if (proveedor === 'GEMINI') return id.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  return id.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Construye el cliente del SDK según el proveedor y la API Key (descifrada). */
export function crearModelo(proveedor: ProveedorIA, apiKey: string, modelo: string): LanguageModel {
  switch (proveedor) {
    case 'OPENAI':
      return createOpenAI({ apiKey })(modelo)
    case 'GEMINI':
      return createGoogleGenerativeAI({ apiKey })(modelo)
    case 'ANTHROPIC':
      return createAnthropic({ apiKey })(modelo)
  }
}

/** Catálogo en vivo de modelos de la API del proveedor; fallback curado si falla. */
export async function listarModelos(
  proveedor: ProveedorIA,
  apiKey: string
): Promise<{ modelos: ModeloIA[]; fuente: 'VIVA' | 'FALLBACK' }> {
  const endpoints: Record<ProveedorIA, string> = {
    OPENAI: 'https://api.openai.com/v1/models',
    GEMINI: 'https://generativelanguage.googleapis.com/v1beta/models',
    ANTHROPIC: 'https://api.anthropic.com/v1/models',
  }
  try {
    const res = await fetch(endpoints[proveedor], {
      headers:
        proveedor === 'GEMINI'
          ? { 'x-goog-api-key': apiKey }
          : proveedor === 'ANTHROPIC'
            ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
            : { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as {
      data?: Array<{ id: string }>
      models?: Array<{ name: string }>
    }
    const ids: string[] = (
      json.data?.map((m) => m.id) ?? json.models?.map((m) => m.name.replace(/^models\//, '')) ?? []
    )
      .filter((id) => !/(embed|tts|whisper|audio|image|moderation|vision-only|aqa|gemini-1\.0)/i.test(id))
      .filter((id) => id.length > 0)
      .sort()
    if (ids.length === 0) throw new Error('lista vacía')
    return {
      modelos: ids.map((id) => ({ id, nombre: nombreLegible(proveedor, id), costo: etiquetarCosto(id) })),
      fuente: 'VIVA',
    }
  } catch {
    // Fallback honesto: lista curada; la UI muestra que no fue catálogo en vivo.
    return { modelos: MODELOS_FALLBACK[proveedor], fuente: 'FALLBACK' }
  }
}

/** Prueba mínima de conexión: valida la key y mide latencia (pocos tokens). */
export async function probarConexion(
  proveedor: ProveedorIA,
  apiKey: string,
  modelo: string
): Promise<ResultadoPrueba> {
  const inicio = Date.now()
  try {
    const { text } = await generateText({
      model: crearModelo(proveedor, apiKey, modelo),
      prompt: 'Responde únicamente con la palabra: OK',
      maxOutputTokens: 10,
      abortSignal: AbortSignal.timeout(20_000),
    })
    return {
      ok: true,
      latenciaMs: Date.now() - inicio,
      mensaje: `Conexión correcta con ${ETIQUETAS_PROVEEDOR[proveedor]} (${text.trim().slice(0, 20) || 'sin respuesta'})`,
    }
  } catch (e) {
    return {
      ok: false,
      latenciaMs: Date.now() - inicio,
      mensaje: e instanceof Error ? traducirError(e.message) : 'Error desconocido',
    }
  }
}

/** Traduce errores comunes de los proveedores a mensajes útiles en español. */
function traducirError(msg: string): string {
  const m = msg.toLowerCase()
  if (m.includes('401') || m.includes('invalid_api_key') || m.includes('api key not valid'))
    return 'API Key inválida o revocada para este proveedor'
  if (m.includes('429') || m.includes('rate limit')) return 'Límite de uso alcanzado (429): intente en unos minutos'
  if (m.includes('404') || m.includes('not_found') || m.includes('model'))
    return 'El modelo no existe o la key no tiene acceso a él'
  if (m.includes('aborted') || m.includes('timeout')) return 'Tiempo de espera agotado con el proveedor'
  if (m.includes('fetch failed') || m.includes('enotfound') || m.includes('econnrefused'))
    return 'No se pudo conectar con el proveedor (red)'
  return `Error del proveedor: ${msg.slice(0, 160)}`
}

/** Excepción útil para las routes: 503 si no hay config de IA. */
export function exigirConfigurada<T extends { activo: boolean }>(config: T | null): T {
  if (!config || !config.activo)
    throw new ApiError(503, 'El módulo IA no está configurado: configure el proveedor en Configuración → IA')
  return config
}
