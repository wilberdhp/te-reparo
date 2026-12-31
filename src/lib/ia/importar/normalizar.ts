// Normalización y similitud para la importación (F4, plan §8 etapas 3 y 5).
// Funciones PURAS (sin Prisma/IA): se usan en el emparejamiento en cascada,
// en el parseo de números sucios y en las sugerencias de categoría.
//
// Similitud: trigramas de caracteres + coeficiente de Dice (0-1). El plan
// propone pg_trgm con fallback a similitud en servidor: se usa directamente
// la de servidor — no depende de extensiones de Postgres (Railway-friendly)
// y con el catálogo en memoria (≤5000 por taller) va sobrada.

/** Texto de comparación: minúsculas, sin tildes, sin espacios múltiples. */
export function normalizarTexto(s: string | null | undefined): string {
  if (!s) return ''
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Clave de agrupamiento: alfanumérico puro (une "mica-13 pro" y "MICA 13 PRO"). */
export function claveNormalizada(s: string | null | undefined): string {
  return normalizarTexto(s).replace(/[^a-z0-9]+/g, '')
}

/** Trigramas de un texto normalizado (con relleno para textos cortos). */
function trigramas(s: string): Set<string> {
  const t = `  ${s} `
  const out = new Set<string>()
  for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3))
  return out
}

/** Similitud 0-1 (Dice sobre trigramas de caracteres). */
export function similitud(a: string, b: string): number {
  const na = normalizarTexto(a)
  const nb = normalizarTexto(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  const ca = claveNormalizada(a)
  const cb = claveNormalizada(b)
  if (ca && ca === cb) return 0.97 // misma clave, distinta puntuación
  if (ca.length > 3 && cb.length > 3 && (ca.includes(cb) || cb.includes(ca))) {
    // "mica iphone 13" ⊂ "mica iphone 13 pro max": casi seguro la misma idea
    const corta = Math.min(ca.length, cb.length)
    const larga = Math.max(ca.length, cb.length)
    return Math.max(0.78, 0.78 + 0.2 * (corta / larga))
  }
  const ta = trigramas(na)
  const tb = trigramas(nb)
  if (ta.size === 0 || tb.size === 0) return 0
  let inter = 0
  for (const g of ta) if (tb.has(g)) inter++
  return (2 * inter) / (ta.size + tb.size)
}

/** Umbral de «posible duplicado» por nombre (por debajo → NUEVO). */
export const UMBRAL_DUPLICADO = 0.72

/**
 * Parseo de números sucios: "$5.50" → 5.5 · "5,50" → 5.5 · "1.234,56" → 1234.56
 * "1,234.56" → 1234.56 · "5 usd" → 5 · "10u" → 10. Devuelve null si no es
 * número. Heurística para separadores ambiguos ("5.000" → 5000 porque son
 * 3 dígitos exactos tras el punto; "5.50" → 5.5 porque son ≤2).
 */
export function parsearNumero(s: string | null | undefined): number | null {
  if (s === null || s === undefined) return null
  let t = normalizarTexto(s)
  if (!t) return null
  // moneda/unidades embebidas: "5 usd", "$5.50", "10u", "5 cuc"
  t = t.replace(/(usd|cuc|\$|us\$|dolares?|dollar?|cup|mn|pesos?|eur|€|euros?)/g, '')
  t = t.replace(/\b(ud|uds|un|uns|unidad|unidades|u|pzas|piezas|pcs)\b\.?/g, '')
  t = t.replace(/[^\d.,-]/g, '').trim()
  if (!t || !/\d/.test(t)) return null
  const negativo = t.startsWith('-')
  t = t.replace(/-/g, '')
  const tienePunto = t.includes('.')
  const tieneComa = t.includes(',')
  let limpio: string
  if (tienePunto && tieneComa) {
    // el separador que aparece ÚLTIMO es el decimal (convención de es-CU y en-US)
    const ultimoPunto = t.lastIndexOf('.')
    const ultimaComa = t.lastIndexOf(',')
    limpio = ultimaComa > ultimoPunto
      ? t.replace(/\./g, '').replace(',', '.') // 1.234,56
      : t.replace(/,/g, '') // 1,234.56
  } else if (tieneComa) {
    const partes = t.split(',')
    limpio =
      partes.length === 2 && partes[1].length !== 3
        ? t.replace(',', '.') // "5,50" → 5.5
        : t.replace(/,/g, '') // "1,234" → 1234 (miles)
  } else if (tienePunto) {
    const partes = t.split('.')
    limpio =
      partes.length === 2 && partes[1].length !== 3
        ? t // "5.50" → 5.5
        : t.replace(/\./g, '') // "5.000" → 5000 (miles)
  } else {
    limpio = t
  }
  const n = Number(limpio)
  if (!Number.isFinite(n)) return null
  return negativo ? -n : n
}

/** Detecta moneda insinuada en el texto de la celda ("$", "usd", "cup", "€"). */
export function monedaDeTexto(s: string | null | undefined): 'CUP' | 'USD' | 'EUR' | null {
  const t = normalizarTexto(s)
  if (!t) return null
  if (/(usd|cuc|\$|us\$|dolares?|dollar?)/.test(t)) return 'USD'
  if (/(eur|€|euros?)/.test(t)) return 'EUR'
  if (/(cup|\bmn\b|pesos?)/.test(t)) return 'CUP'
  return null
}

/** Unidad embebida en una celda ("5 unidades" → "u", "2 metros" → "m"). */
export function unidadDeTexto(s: string | null | undefined): string | null {
  const t = normalizarTexto(s)
  if (!t) return null
  if (/\b(metros?|mts?)\b/.test(t)) return 'm'
  if (/\b(cm|centimetros?)\b/.test(t)) return 'cm'
  if (/\b(litros?|lts?|l)\b/.test(t)) return 'l'
  if (/\b(kilos?|kg|kgs?)\b/.test(t)) return 'kg'
  if (/\b(cajas?|box)\b/.test(t)) return 'caja'
  if (/\b(pares?)\b/.test(t)) return 'par'
  if (/\b(rolls?|rollos?)\b/.test(t)) return 'rollo'
  if (/\b(unidades?|uds?|uns?|u|pzas?|piezas?|pcs)\b/.test(t)) return 'u'
  return null
}

/** Redondea la confianza a 2 decimales para persistirla (Decimal de Prisma). */
export function redondearConfianza(v: number): number {
  return Math.round(Math.max(0, Math.min(1, v)) * 100) / 100
}
