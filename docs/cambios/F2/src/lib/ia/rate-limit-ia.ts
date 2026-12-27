// Rate limiting en memoria para las llamadas al proveedor de IA
// (30 peticiones/hora por usuario — plan §10). Mismo patrón que
// rate-limit.ts del login; en multi-instancia mover a Redis.
const VENTANA_MS = 60 * 60 * 1000
const MAX_LLAMADAS = 30

const contadores = new Map<string, { llamadas: number; expira: number; tokens: number }>()

export function limiteIaExcedido(usuarioId: string): boolean {
  const e = contadores.get(usuarioId)
  if (!e) return false
  if (Date.now() > e.expira) {
    contadores.delete(usuarioId)
    return false
  }
  return e.llamadas >= MAX_LLAMADAS
}

/** Registra una llamada (o lanza si ya excedió); devuelve las restantes. */
export function registrarLlamadaIa(usuarioId: string): number {
  let e = contadores.get(usuarioId)
  if (!e || Date.now() > e.expira) {
    e = { llamadas: 0, expira: Date.now() + VENTANA_MS, tokens: 0 }
    contadores.set(usuarioId, e)
  }
  e.llamadas += 1
  return MAX_LLAMADAS - e.llamadas
}

/** Suma tokens consumidos al contador del usuario (informativo). */
export function sumarTokensIa(usuarioId: string, tokensIn: number, tokensOut: number): void {
  const e = contadores.get(usuarioId)
  if (e) e.tokens += tokensIn + tokensOut
}

export function estadoLlamadasIa(usuarioId: string): { usadas: number; restantes: number } {
  const e = contadores.get(usuarioId)
  if (!e || Date.now() > e.expira) return { usadas: 0, restantes: MAX_LLAMADAS }
  return { usadas: e.llamadas, restantes: Math.max(0, MAX_LLAMADAS - e.llamadas) }
}

/** Limpieza periódica para no acumular memoria. */
if (typeof setInterval === 'function') {
  const t = setInterval(() => {
    const ahora = Date.now()
    for (const [k, v] of contadores) {
      if (ahora > v.expira) contadores.delete(k)
    }
  }, VENTANA_MS)
  // no bloquear el cierre del proceso en Node/Bun
  ;(t as unknown as { unref?: () => void }).unref?.()
}
