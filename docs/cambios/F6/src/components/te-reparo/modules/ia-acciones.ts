'use client'
// Catálogo de acciones del chat IA para la UI (§4 del plan). Se duplica del
// servidor (src/lib/ia/chat.ts) a propósito: la UI no debe importar código
// de servidor (Prisma/crypto). `disponible` se activa por fase: reportes ✅
// (F3), importar ✅ (F4), auditoría ✅ (F5) y pregunta libre ✅ (F6).
export const ACCIONES_UI = [
  {
    tipo: 'REPORTE',
    emoji: '📊',
    titulo: 'Reportes',
    descripcion: 'Informes de ventas e inventario redactados por la IA',
    disponible: true,
    mensajeDisparo: 'Quiero generar un informe',
  },
  {
    tipo: 'IMPORTAR',
    emoji: '📥',
    titulo: 'Importar',
    descripcion: 'Carga masiva de productos desde Excel/CSV',
    disponible: true,
    mensajeDisparo: 'Quiero importar productos',
  },
  {
    tipo: 'AUDITORIA',
    emoji: '🧹',
    titulo: 'Auditoría',
    descripcion: 'Análisis de inconsistencias del inventario',
    disponible: true,
    mensajeDisparo: 'Quiero auditar el inventario',
  },
  {
    tipo: 'PREGUNTA',
    emoji: '❓',
    titulo: 'Preguntar',
    descripcion: 'Preguntas puntuales a los datos con consultas de solo lectura',
    disponible: true,
    mensajeDisparo: 'Quiero hacerle una pregunta a los datos',
  },
] as const

// ============================================================
// Plantillas de informes (espejo del servidor, src/lib/ia/reportes.ts)
// ============================================================
export const PLANTILLAS_UI = [
  { id: 'VENTAS', titulo: 'Ventas del período', descripcion: 'Facturación, ticket promedio, métodos de pago y comparativa entre talleres.' },
  { id: 'TOP_PRODUCTOS', titulo: 'Top productos', descripcion: 'Más vendidos y más devueltos por unidades e importe.' },
  { id: 'STOCK_MUERTO', titulo: 'Stock muerto', descripcion: 'Existencias sin movimiento en 60 días y valor inmovilizado.' },
  { id: 'RENTABILIDAD', titulo: 'Rentabilidad por categoría', descripcion: 'Stock a costo vs. precio, márgenes y productos mal costeados.' },
  { id: 'GARANTIAS', titulo: 'Garantías y devoluciones', descripcion: 'Reclamaciones por técnico y producto con tasa de fallas.' },
] as const

export type PlantillaUI = (typeof PLANTILLAS_UI)[number]['id']

/** Deduce la plantilla desde texto libre del enrutador («ventas», «stock muerto»…). */
export function plantillaDeTexto(t?: string): PlantillaUI | null {
  if (!t) return null
  const s = t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  if (s.includes('top') || s.includes('vendido') || s.includes('producto')) return 'TOP_PRODUCTOS'
  if (s.includes('muerto') || s.includes('inventario') || s.includes('existencia')) return 'STOCK_MUERTO'
  if (s.includes('rentab') || s.includes('gananc') || s.includes('margen') || s.includes('categoria')) return 'RENTABILIDAD'
  if (s.includes('garant') || s.includes('devol') || s.includes('falla')) return 'GARANTIAS'
  if (s.includes('venta') || s.includes('factur')) return 'VENTAS'
  return null
}

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]

function etiqueta(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

/** Etiqueta AAAA-MM-DD del día civil HOY (zona local del navegador, la del negocio). */
export function hoyEtiqueta(): string {
  return etiqueta(new Date())
}

/**
 * Traduce un período en lenguaje natural («diciembre», «últimos 30 días»,
 * «este mes», «semana pasada»…) al rango [desde, hasta] en etiquetas
 * AAAA-MM-DD. Default: últimos 30 días (hoy incluido).
 */
export function rangoDeTexto(t?: string, hoy = new Date()): { desde: string; hasta: string } {
  const hoyEtq = etiqueta(hoy)
  const fin = hoyEtq
  const sumarDias = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
  if (t) {
    const s = t
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
    // «últimos N días» / «N días»
    const dias = s.match(/(?:ultim(?:o|os)|pasad[oa]s?)\s+(\d{1,3})\s+di[aa]s/) ?? s.match(/^(\d{1,3})\s+di[aa]s$/)
    if (dias) return { desde: etiqueta(sumarDias(hoy, -(parseInt(dias[1], 10) - 1))), hasta: fin }
    if (s.includes('hoy')) return { desde: fin, hasta: fin }
    if (s.includes('ayer')) return { desde: etiqueta(sumarDias(hoy, -1)), hasta: etiqueta(sumarDias(hoy, -1)) }
    if (s.includes('semana')) {
      const lunes = sumarDias(hoy, -((hoy.getDay() + 6) % 7))
      if (s.includes('pasad') || s.includes('anterior')) {
        return { desde: etiqueta(sumarDias(lunes, -7)), hasta: etiqueta(sumarDias(lunes, -1)) }
      }
      return { desde: etiqueta(lunes), hasta: fin }
    }
    if (s.includes('mes')) {
      if (s.includes('pasad') || s.includes('anterior')) {
        const inicio = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)
        const finMes = new Date(hoy.getFullYear(), hoy.getMonth(), 0)
        return { desde: etiqueta(inicio), hasta: etiqueta(finMes) }
      }
      return { desde: etiqueta(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), hasta: fin }
    }
    // «año» se normaliza a «ano» (la ñ pierde la tilde con NFD): comprobar
    // con límite de palabra para no chocar con «mano», «hermano», etc.
    if (/\bano\b/.test(s) || s.includes('anual')) {
      return { desde: etiqueta(new Date(hoy.getFullYear(), 0, 1)), hasta: fin }
    }
    // Mes por nombre, con año opcional («diciembre», «diciembre 2026»).
    // El «hasta» nunca pasa de HOY: lo que aún no ha ocurrido no se informa.
    const idxMes = MESES.findIndex((m) => s.includes(m))
    if (idxMes >= 0) {
      const año = parseInt(s.match(/(20\d{2})/)?.[1] ?? '', 10)
      const y = Number.isFinite(año) ? año : hoy.getFullYear()
      const inicio = new Date(y, idxMes, 1)
      const finMes = new Date(y, idxMes + 1, 0)
      // mes futuro del año en curso → interpretar del año pasado
      const ajustado = inicio > hoy && y === hoy.getFullYear() ? new Date(y - 1, idxMes, 1) : inicio
      const finAjustado = ajustado === inicio ? finMes : new Date(y - 1, idxMes + 1, 0)
      const hasta = etiqueta(finAjustado) > hoyEtq ? hoyEtq : etiqueta(finAjustado)
      return { desde: etiqueta(ajustado), hasta }
    }
    // Año suelto («2026») → hasta hoy si es el año en curso
    const año = s.match(/^(20\d{2})$/)
    if (año) {
      const hasta = `${año[1]}-12-31` > hoyEtq ? hoyEtq : `${año[1]}-12-31`
      return { desde: `${año[1]}-01-01`, hasta }
    }
  }
  return { desde: etiqueta(sumarDias(hoy, -29)), hasta: fin }
}
