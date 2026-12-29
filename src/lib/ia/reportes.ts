// Plantillas de informes del módulo IA (F3, plan docs/PLAN-MODULO-IA.md §6).
//
// Principio rector: los AGREGADOS los calcula el servidor con Prisma
// (cifras exactas, sin alucinaciones posibles) y la IA SOLO redacta el
// análisis a partir del bloque DATOS que aquí se construye. La IA nunca
// calcula números: los recibe.
//
//  · PLANTILLAS_REPORTE: catálogo de las 5 plantillas iniciales (§6.1–§6.5).
//  · calcularReporte(): agrega con Prisma/groupBy/SQL crudo acotado y
//    devuelve { titulo, digest, datos } — digest es el bloque de cifras
//    (en español, formateadas) que viaja al modelo.
//  · promptRedaccion(): system + user prompt de la redacción (estructuras
//    obligatorias: resumen ejecutivo, hallazgos, anomalías, recomendaciones).
//
// El interruptor "incluir todos los talleres" es tallerId = null: cada
// plantilla añade entonces la comparativa entre talleres al digest.
import { db } from '@/lib/db'
import { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/http'
import { D, d2, Decimal, convertirACUP, formatoCUP, formatoNumero } from '@/lib/money'
import { tasasVigentes } from '@/lib/ajustes'
import { fechaCorta, parseFechaCorta, ventanaDia } from '@/lib/fecha'

// ============================================================
// Catálogo de plantillas (§6: 4–5 iniciales en F3)
// ============================================================
export const PLANTILLAS_REPORTE = [
  {
    id: 'VENTAS',
    titulo: 'Ventas del período',
    descripcion: 'Total facturado por moneda, ticket promedio, métodos de pago, mejores días y comparativa entre talleres.',
  },
  {
    id: 'TOP_PRODUCTOS',
    titulo: 'Top productos',
    descripcion: 'Productos más vendidos y más devueltos del período, por unidades e importe.',
  },
  {
    id: 'STOCK_MUERTO',
    titulo: 'Stock muerto',
    descripcion: 'Productos con existencias sin movimiento en 60 días: valor inmovilizado y categorías afectadas.',
  },
  {
    id: 'RENTABILIDAD',
    titulo: 'Rentabilidad por categoría',
    descripcion: 'Valor del stock a costo y a precio de venta, margen por categoría y productos mal costeados.',
  },
  {
    id: 'GARANTIAS',
    titulo: 'Garantías y devoluciones',
    descripcion: 'Reclamaciones de garantía y devoluciones del período, por técnico y producto, con tasa de fallas.',
  },
] as const

export type PlantillaReporte = (typeof PLANTILLAS_REPORTE)[number]['id']
export const IDS_PLANTILLA = PLANTILLAS_REPORTE.map((p) => p.id) as PlantillaReporte[]

export function esPlantilla(x: string): x is PlantillaReporte {
  return IDS_PLANTILLA.includes(x as PlantillaReporte)
}

// ============================================================
// Período y contexto
// ============================================================
export interface ContextoReporte {
  plantilla: PlantillaReporte
  desde: Date // inicio civil (inclusivo)
  hasta: Date // fin civil (EXCLUSIVO)
  tallerId: string | null // null = todos los talleres
  nombreTaller: string // etiqueta para el digest
}

/** Etiqueta del día civil: '2026-12-30' → '30/12/2026'. */
function fmtDia(instante: Date): string {
  const [y, m, d] = fechaCorta(instante).split('-')
  return `${d}/${m}/${y}`
}

/**
 * Valida el período 'YYYY-MM-DD' + 'YYYY-MM-DD' y lo convierte a la ventana
 * civil [desde, hasta) en la zona del negocio. Tope de 400 días por informe.
 */
export function validarPeriodo(desdeStr: string, hastaStr: string): { desde: Date; hasta: Date } {
  const claveDesde = parseFechaCorta(desdeStr)
  const claveHasta = parseFechaCorta(hastaStr)
  if (!claveDesde || !claveHasta) throw new ApiError(400, 'Período inválido: use fechas AAAA-MM-DD')
  const desde = ventanaDia(desdeStr).inicio
  const hasta = ventanaDia(hastaStr).fin // exclusivo: incluye el día completo de hastaStr
  if (desde >= hasta) throw new ApiError(400, 'El inicio del período debe ser anterior al fin')
  const dias = (hasta.getTime() - desde.getTime()) / 86_400_000
  if (dias > 400) throw new ApiError(400, 'El período no puede superar 400 días: divida en varios informes')
  return { desde, hasta }
}

/** Decimal → number con 2 decimales (para JSON/datos). */
function n(v: Decimal.Value | null | undefined): number {
  return d2(D(v)).toNumber()
}

// ============================================================
// Cálculo por plantilla
// ============================================================
export interface ResultadoCalculo {
  titulo: string
  digest: string // bloque de cifras exactas que viaja al modelo
  datos: Record<string, unknown> // agregados crudos (datosJson, reproducibilidad)
}

export async function calcularReporte(ctx: ContextoReporte): Promise<ResultadoCalculo> {
  switch (ctx.plantilla) {
    case 'VENTAS':
      return calcularVentas(ctx)
    case 'TOP_PRODUCTOS':
      return calcularTopProductos(ctx)
    case 'STOCK_MUERTO':
      return calcularStockMuerto(ctx)
    case 'RENTABILIDAD':
      return calcularRentabilidad(ctx)
    case 'GARANTIAS':
      return calcularGarantias(ctx)
  }
}

/** Encabezado común del digest (período, taller, aviso de fuente). */
function encabezado(ctx: ContextoReporte): string[] {
  return [
    `INFORME: ${tituloDe(ctx)}`,
    `Período: ${fmtDia(ctx.desde)} – ${fmtDia(new Date(ctx.hasta.getTime() - 1))} (días civiles, zona ${process.env.ZONA_HORARIA || 'America/Havana'})`,
    `Alcance: ${ctx.nombreTaller}`,
    '',
    'DATOS EXACTOS calculados por el sistema sobre la base de datos real (única fuente de verdad; NO recalcule ni invente cifras):',
  ]
}

export function tituloDe(ctx: ContextoReporte): string {
  const plantilla = PLANTILLAS_REPORTE.find((p) => p.id === ctx.plantilla)
  return `${plantilla?.titulo ?? ctx.plantilla} · ${fmtDia(ctx.desde)}–${fmtDia(new Date(ctx.hasta.getTime() - 1))}`
}

// ------------------------------------------------------------
// 1) VENTAS DEL PERÍODO (§6.1)
// ------------------------------------------------------------
async function calcularVentas(ctx: ContextoReporte): Promise<ResultadoCalculo> {
  const filtroVenta = {
    fecha: { gte: ctx.desde, lt: ctx.hasta },
    ...(ctx.tallerId ? { tallerId: ctx.tallerId } : {}),
  }

  const [totales, porEstado, pagos, ventas, devoluciones, porVendedor, porTaller] = await Promise.all([
    db.venta.aggregate({ where: filtroVenta, _count: true, _sum: { totalCUP: true } }),
    db.venta.groupBy({ by: ['estado'], where: filtroVenta, _count: true, _sum: { totalCUP: true } }),
    db.pagoVenta.groupBy({
      by: ['metodo', 'moneda'],
      where: { venta: filtroVenta },
      _count: true,
      _sum: { monto: true, montoCUP: true },
    }),
    db.venta.findMany({ where: filtroVenta, select: { fecha: true, totalCUP: true } }),
    db.devolucion.aggregate({
      where: {
        fecha: { gte: ctx.desde, lt: ctx.hasta },
        ...(ctx.tallerId ? { venta: { tallerId: ctx.tallerId } } : {}),
      },
      _count: true,
      _sum: { totalCUP: true },
    }),
    db.venta.groupBy({ by: ['vendedorUsuarioId'], where: filtroVenta, _count: true, _sum: { totalCUP: true } }),
    ctx.tallerId
      ? Promise.resolve(null)
      : db.venta.groupBy({ by: ['tallerId'], where: { fecha: { gte: ctx.desde, lt: ctx.hasta } }, _count: true, _sum: { totalCUP: true } }),
  ])

  const cantidadVentas = totales._count
  const totalCUP = D(totales._sum.totalCUP)
  const ticketPromedio = cantidadVentas > 0 ? d2(totalCUP.div(cantidadVentas)) : new Decimal(0)

  // Serie por día civil (zona del negocio), agrupada en JS con fechaCorta().
  const porDia = new Map<string, { ventas: number; total: Decimal }>()
  for (const v of ventas) {
    const dia = fechaCorta(v.fecha)
    const e = porDia.get(dia) ?? { ventas: 0, total: new Decimal(0) }
    e.ventas += 1
    e.total = e.total.add(D(v.totalCUP))
    porDia.set(dia, e)
  }
  const diasOrdenados = [...porDia.entries()].sort((a, b) => b[1].total.comparedTo(a[1].total))
  const mejoresDias = diasOrdenados.slice(0, 5)

  // Nombres de vendedores y talleres para las comparativas.
  const [vendedores, talleres] = await Promise.all([
    porVendedor.length
      ? db.usuario.findMany({
          where: { id: { in: porVendedor.map((g) => g.vendedorUsuarioId) } },
          select: { id: true, nombre: true },
        })
      : Promise.resolve([] as Array<{ id: string; nombre: string }>),
    porTaller
      ? db.taller.findMany({ select: { id: true, nombre: true } })
      : Promise.resolve([] as Array<{ id: string; nombre: string }>),
  ])
  const nombreVendedor = new Map(vendedores.map((v) => [v.id, v.nombre]))
  const nombreTaller = new Map(talleres.map((t) => [t.id, t.nombre]))

  const lineas: string[] = encabezado(ctx)
  lineas.push(
    `- Ventas emitidas: ${cantidadVentas}`,
    `- Total facturado: ${formatoCUP(totalCUP)} (todo convertido a CUP con la tasa vigente AL MOMENTO de cada venta)`,
    `- Ticket promedio: ${formatoCUP(ticketPromedio)}`
  )
  if (cantidadVentas === 0) {
    lineas.push('', '- No hubo ventas en el período: el informe debe decirlo con claridad y analizar por qué (¿período sin operación?)')
  }
  lineas.push('- Por estado de la venta:')
  for (const e of porEstado) {
    lineas.push(`    · ${e.estado}: ${e._count} ventas, ${formatoCUP(D(e._sum.totalCUP))}`)
  }
  lineas.push('- Cobros por método de pago y moneda:')
  if (pagos.length === 0) lineas.push('    · (sin pagos registrados)')
  for (const p of pagos.sort((a, b) => D(b._sum.montoCUP).comparedTo(D(a._sum.montoCUP)))) {
    lineas.push(
      `    · ${p.metodo} en ${p.moneda}: ${formatoNumero(D(p._sum.monto))} ${p.moneda} (${formatoCUP(D(p._sum.montoCUP))}) en ${p._count} cobros`
    )
  }
  lineas.push('- Devoluciones del período:', `    · ${devoluciones._count} devoluciones por ${formatoCUP(D(devoluciones._sum.totalCUP))}`)
  if (mejoresDias.length > 0) {
    lineas.push('- Mejores días por facturación:')
    for (const [dia, e] of mejoresDias) {
      const [y, m, d] = dia.split('-')
      lineas.push(`    · ${d}/${m}/${y}: ${e.ventas} ventas, ${formatoCUP(e.total)}`)
    }
    const diasConVenta = porDia.size
    const diasTotales = Math.round((ctx.hasta.getTime() - ctx.desde.getTime()) / 86_400_000)
    lineas.push(`- Se vendió en ${diasConVenta} de los ${diasTotales} días del período`)
  }
  const topVendedores = porVendedor.sort((a, b) => D(b._sum.totalCUP).comparedTo(D(a._sum.totalCUP))).slice(0, 5)
  if (topVendedores.length > 1) {
    lineas.push('- Por vendedor:')
    for (const v of topVendedores) {
      lineas.push(`    · ${nombreVendedor.get(v.vendedorUsuarioId) ?? 'Usuario'}: ${v._count} ventas, ${formatoCUP(D(v._sum.totalCUP))}`)
    }
  }
  if (porTaller) {
    lineas.push('- Comparativa entre talleres:')
    for (const t of porTaller.sort((a, b) => D(b._sum.totalCUP).comparedTo(D(a._sum.totalCUP)))) {
      lineas.push(`    · ${nombreTaller.get(t.tallerId) ?? t.tallerId}: ${t._count} ventas, ${formatoCUP(D(t._sum.totalCUP))}`)
    }
  }

  return {
    titulo: tituloDe(ctx),
    digest: lineas.join('\n'),
    datos: {
      cantidadVentas,
      totalCUP: n(totalCUP),
      ticketPromedio: n(ticketPromedio),
      porEstado: porEstado.map((e) => ({ estado: e.estado, ventas: e._count, totalCUP: n(e._sum.totalCUP) })),
      pagos: pagos.map((p) => ({
        metodo: p.metodo,
        moneda: p.moneda,
        cobros: p._count,
        monto: n(p._sum.monto),
        montoCUP: n(p._sum.montoCUP),
      })),
      devoluciones: { cantidad: devoluciones._count, totalCUP: n(devoluciones._sum.totalCUP) },
      mejoresDias: mejoresDias.map(([dia, e]) => ({ dia, ventas: e.ventas, totalCUP: n(e.total) })),
      porVendedor: topVendedores.map((v) => ({
        vendedor: nombreVendedor.get(v.vendedorUsuarioId) ?? v.vendedorUsuarioId,
        ventas: v._count,
        totalCUP: n(v._sum.totalCUP),
      })),
      ...(porTaller
        ? {
            porTaller: porTaller.map((t) => ({
              taller: nombreTaller.get(t.tallerId) ?? t.tallerId,
              ventas: t._count,
              totalCUP: n(t._sum.totalCUP),
            })),
          }
        : {}),
    },
  }
}

// ------------------------------------------------------------
// 2) TOP PRODUCTOS (§6.2)
// ------------------------------------------------------------
async function calcularTopProductos(ctx: ContextoReporte): Promise<ResultadoCalculo> {
  const filtroVenta = {
    fecha: { gte: ctx.desde, lt: ctx.hasta },
    ...(ctx.tallerId ? { tallerId: ctx.tallerId } : {}),
  }

  const grupos = await db.ventaItem.groupBy({
    by: ['productoId'],
    where: { venta: filtroVenta },
    _sum: { cantidad: true, cantidadDevuelta: true, subtotalCUP: true },
  })

  const ids = grupos.map((g) => g.productoId)
  const productos = ids.length
    ? await db.producto.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true, categoria: true } })
    : []
  const producto = new Map(productos.map((p) => [p.id, p]))

  // Netas = vendidas − devueltas; importe bruto del período (subtotalCUP).
  const filas = grupos
    .map((g) => {
      const p = producto.get(g.productoId)
      const brutas = D(g._sum.cantidad)
      const devueltas = D(g._sum.cantidadDevuelta)
      return {
        nombre: p?.nombre ?? g.productoId,
        categoria: p?.categoria ?? '—',
        brutas,
        devueltas,
        netas: brutas.minus(devueltas),
        importeCUP: D(g._sum.subtotalCUP),
      }
    })
    .sort((a, b) => b.netas.comparedTo(a.netas))
  const topVendidos = filas.filter((f) => f.netas.greaterThan(0)).slice(0, 15)
  const masDevueltos = filas.filter((f) => f.devueltas.greaterThan(0)).sort((a, b) => b.devueltas.comparedTo(a.devueltas)).slice(0, 10)

  // Concentración por categoría (unidades netas).
  const porCategoria = new Map<string, Decimal>()
  for (const f of filas) porCategoria.set(f.categoria, (porCategoria.get(f.categoria) ?? new Decimal(0)).add(f.netas))
  const categorias = [...porCategoria.entries()].sort((a, b) => b[1].comparedTo(a[1])).slice(0, 8)

  const unidadesNetas = filas.reduce((acc, f) => acc.add(f.netas), new Decimal(0))
  const importeTotal = filas.reduce((acc, f) => acc.add(f.importeCUP), new Decimal(0))

  const lineas: string[] = encabezado(ctx)
  lineas.push(
    `- Unidades netas vendidas (menos devueltas): ${formatoNumero(unidadesNetas)}`,
    `- Importe total del período: ${formatoCUP(importeTotal)}`,
    `- Productos distintos vendidos: ${filas.filter((f) => f.netas.greaterThan(0)).length}`
  )
  if (topVendidos.length === 0) {
    lineas.push('', '- No hubo ventas de productos en el período: el informe debe señalarlo con claridad.')
  } else {
    lineas.push('- Top productos por unidades netas:')
    topVendidos.forEach((f, i) => {
      lineas.push(
        `    ${i + 1}. ${f.nombre} (${f.categoria}): ${formatoNumero(f.netas)} u — ${formatoCUP(f.importeCUP)}`
      )
    })
    const top5Unidades = topVendidos.slice(0, 5).reduce((acc, f) => acc.add(f.netas), new Decimal(0))
    lineas.push(
      `- Los 5 primeros concentran ${formatoNumero(top5Unidades)} u de ${formatoNumero(unidadesNetas)} (${formatoNumero(
        unidadesNetas.isZero() ? new Decimal(0) : d2(top5Unidades.div(unidadesNetas).times(100))
      )}% del total)`
    )
    lineas.push('- Unidades por categoría (netas):')
    for (const [cat, u] of categorias) lineas.push(`    · ${cat}: ${formatoNumero(u)} u`)
  }
  if (masDevueltos.length > 0) {
    lineas.push('- Productos más devueltos (unidades):')
    masDevueltos.forEach((f, i) => {
      lineas.push(`    ${i + 1}. ${f.nombre} (${f.categoria}): ${formatoNumero(f.devueltas)} u devueltas de ${formatoNumero(f.brutas)} vendidas`)
    })
  } else {
    lineas.push('- Devoluciones de productos en el período: ninguna')
  }

  return {
    titulo: tituloDe(ctx),
    digest: lineas.join('\n'),
    datos: {
      unidadesNetas: n(unidadesNetas),
      importeTotalCUP: n(importeTotal),
      topVendidos: topVendidos.map((f) => ({
        nombre: f.nombre,
        categoria: f.categoria,
        netas: n(f.netas),
        importeCUP: n(f.importeCUP),
      })),
      masDevueltos: masDevueltos.map((f) => ({
        nombre: f.nombre,
        categoria: f.categoria,
        devueltas: n(f.devueltas),
        brutas: n(f.brutas),
      })),
      porCategoria: categorias.map(([cat, u]) => ({ categoria: cat, unidades: n(u) })),
    },
  }
}

// ------------------------------------------------------------
// 3) STOCK MUERTO (§6.3): sin movimiento en 60 días
// ------------------------------------------------------------
const DIAS_SIN_MOVIMIENTO = 60

async function calcularStockMuerto(ctx: ContextoReporte): Promise<ResultadoCalculo> {
  // Un producto está "muerto" si tiene stock y su último movimiento (o su
  // alta en catálogo, si nunca se movió) es anterior a hace 60 días del fin
  // del período consultado. SQL crudo acotado: un solo GROUP BY con MAX.
  const corte = new Date(ctx.hasta.getTime() - DIAS_SIN_MOVIMIENTO * 86_400_000)

  const filas = await db.$queryRaw<
    Array<{ id: string; tallerId: string; nombre: string; categoria: string; cantidad: number; costo: string | Decimal; precio: string | Decimal; monedaPrecio: string; creado: Date; ultima: Date | null }>
  >`
    SELECT p."id", p."tallerId", p."nombre", p."categoria", p."cantidad", p."costo", p."precio", p."monedaPrecio", p."createdAt" AS "creado", MAX(m."fecha") AS "ultima"
    FROM "Producto" p
    LEFT JOIN "MovimientoInventario" m ON m."productoId" = p."id"
    WHERE p."tipo" = 'VENTA' AND p."activo" = true AND p."cantidad" > 0
      ${ctx.tallerId ? Prisma.sql`AND p."tallerId" = ${ctx.tallerId}` : Prisma.empty}
    GROUP BY p."id", p."tallerId", p."nombre", p."categoria", p."cantidad", p."costo", p."precio", p."monedaPrecio", p."createdAt"
  `
  const talleres = await db.taller.findMany({ select: { id: true, nombre: true } })
  const nombreTaller = new Map(talleres.map((t) => [t.id, t.nombre]))
  const tasas = await tasasVigentes()

  const conStock = filas.map((f) => {
    const costoCUP = convertirACUP(D(f.costo), f.monedaPrecio, tasas).times(f.cantidad)
    const referencia = f.ultima ?? f.creado
    const muerto = referencia.getTime() < corte.getTime()
    const diasSinMovimiento = Math.max(0, Math.floor((ctx.hasta.getTime() - referencia.getTime()) / 86_400_000))
    return { ...f, valorCostoCUP: costoCUP, muerto, diasSinMovimiento, nuncaMovido: f.ultima === null }
  })

  const valorTotal = conStock.reduce((a, f) => a.add(f.valorCostoCUP), new Decimal(0))
  const muertos = conStock.filter((f) => f.muerto)
  const valorMuerto = muertos.reduce((a, f) => a.add(f.valorCostoCUP), new Decimal(0))
  const pctMuerto = valorTotal.isZero() ? new Decimal(0) : d2(valorMuerto.div(valorTotal).times(100))

  // Por categoría (valor muerto) y por taller.
  const porCategoria = new Map<string, { valor: Decimal; sku: number }>()
  for (const f of muertos) {
    const e = porCategoria.get(f.categoria) ?? { valor: new Decimal(0), sku: 0 }
    e.valor = e.valor.add(f.valorCostoCUP)
    e.sku += 1
    porCategoria.set(f.categoria, e)
  }
  const categoriasMuertas = [...porCategoria.entries()].sort((a, b) => b[1].valor.comparedTo(a[1].valor)).slice(0, 8)
  const porTaller = new Map<string, { valor: Decimal; sku: number }>()
  for (const f of muertos) {
    const e = porTaller.get(f.tallerId) ?? { valor: new Decimal(0), sku: 0 }
    e.valor = e.valor.add(f.valorCostoCUP)
    e.sku += 1
    porTaller.set(f.tallerId, e)
  }

  const topMuertos = muertos.sort((a, b) => b.valorCostoCUP.comparedTo(a.valorCostoCUP)).slice(0, 12)
  const nuncaMovidos = muertos.filter((f) => f.nuncaMovido).length

  const lineas: string[] = encabezado(ctx)
  lineas.push(
    `Criterio: productos con stock, sin NINGÚN movimiento de inventario en los últimos ${DIAS_SIN_MOVIMIENTO} días (ni entradas ni salidas; los dados de alta hace menos de ${DIAS_SIN_MOVIMIENTO} días sin moverse NO cuentan como muertos). Valorización a costo interno convertida a CUP con las tasas vigentes.`,
    `- Productos con existencias: ${conStock.length}`,
    `- Valor total del stock (a costo): ${formatoCUP(valorTotal)}`,
    `- Productos con stock muerto: ${muertos.length} (${muertos.length === 0 ? '0' : formatoNumero(d2(new Decimal(muertos.length).div(conStock.length || 1).times(100)))}% del catálogo con stock)`,
    `- Valor inmovilizado en stock muerto: ${formatoCUP(valorMuerto)} — ${formatoNumero(pctMuerto)}% del valor del stock`,
    `- De ellos, dados de alta que jamás se movieron: ${nuncaMovidos}`
  )
  if (muertos.length > 0) {
    lineas.push('- Top stock muerto por valor inmovilizado:')
    topMuertos.forEach((f, i) => {
      lineas.push(
        `    ${i + 1}. ${f.nombre} (${f.categoria}, ${nombreTaller.get(f.tallerId) ?? 'taller'}): ${f.cantidad} u — ${formatoCUP(f.valorCostoCUP)} — ${f.nuncaMovido ? 'nunca se movió' : `${f.diasSinMovimiento} días sin movimiento`}`
      )
    })
    lineas.push('- Stock muerto por categoría:')
    for (const [cat, e] of categoriasMuertas) lineas.push(`    · ${cat}: ${e.sku} productos, ${formatoCUP(e.valor)}`)
    if (ctx.tallerId === null) {
      lineas.push('- Stock muerto por taller:')
      for (const [id, e] of porTaller) lineas.push(`    · ${nombreTaller.get(id) ?? id}: ${e.sku} productos, ${formatoCUP(e.valor)}`)
    }
  } else {
    lineas.push('', '- No hay stock muerto con este criterio: todo el inventario con existencias se movió en los últimos 60 días.')
  }

  return {
    titulo: tituloDe(ctx),
    digest: lineas.join('\n'),
    datos: {
      diasSinMovimiento: DIAS_SIN_MOVIMIENTO,
      productosConStock: conStock.length,
      valorStockCUP: n(valorTotal),
      muertos: muertos.length,
      valorMuertoCUP: n(valorMuerto),
      pctValorMuerto: n(pctMuerto),
      nuncaMovidos,
      topMuertos: topMuertos.map((f) => ({
        nombre: f.nombre,
        categoria: f.categoria,
        taller: nombreTaller.get(f.tallerId) ?? f.tallerId,
        cantidad: f.cantidad,
        valorCostoCUP: n(f.valorCostoCUP),
        diasSinMovimiento: f.diasSinMovimiento,
        nuncaMovido: f.nuncaMovido,
      })),
      porCategoria: categoriasMuertas.map(([cat, e]) => ({ categoria: cat, sku: e.sku, valorCUP: n(e.valor) })),
      ...(ctx.tallerId === null
        ? { porTaller: [...porTaller].map(([id, e]) => ({ taller: nombreTaller.get(id) ?? id, sku: e.sku, valorCUP: n(e.valor) })) }
        : {}),
    },
  }
}

// ------------------------------------------------------------
// 4) RENTABILIDAD POR CATEGORÍA (§6.4): precio − costo, a valor de stock
// ------------------------------------------------------------
async function calcularRentabilidad(ctx: ContextoReporte): Promise<ResultadoCalculo> {
  const tasas = await tasasVigentes()
  const productos = await db.producto.findMany({
    where: { activo: true, ...(ctx.tallerId ? { tallerId: ctx.tallerId } : {}) },
    select: { categoria: true, tipo: true, cantidad: true, costo: true, precio: true, monedaPrecio: true, nombre: true },
  })

  const categorias = new Map<string, { sku: number; unidades: number; costoCUP: Decimal; precioCUP: Decimal }>()
  let costoTotal = new Decimal(0)
  let precioTotal = new Decimal(0)
  const enPerdida: Array<{ nombre: string; categoria: string; costoCUP: Decimal; precioCUP: Decimal }> = []
  const sinCosto: Array<{ nombre: string; categoria: string; precioCUP: Decimal }> = []
  let unidadesServicios = 0

  for (const p of productos) {
    if (p.tipo !== 'VENTA') {
      unidadesServicios += 1
      continue
    }
    const costoCUP = convertirACUP(D(p.costo), p.monedaPrecio, tasas)
    const precioCUP = convertirACUP(D(p.precio), p.monedaPrecio, tasas)
    const e = categorias.get(p.categoria) ?? { sku: 0, unidades: 0, costoCUP: new Decimal(0), precioCUP: new Decimal(0) }
    e.sku += 1
    e.unidades += p.cantidad
    const costoStock = costoCUP.times(p.cantidad)
    const precioStock = precioCUP.times(p.cantidad)
    e.costoCUP = e.costoCUP.add(costoStock)
    e.precioCUP = e.precioCUP.add(precioStock)
    categorias.set(p.categoria, e)
    costoTotal = costoTotal.add(costoStock)
    precioTotal = precioTotal.add(precioStock)
    if (costoCUP.greaterThan(0) && precioCUP.lessThan(costoCUP) && p.cantidad > 0) {
      enPerdida.push({ nombre: p.nombre, categoria: p.categoria, costoCUP, precioCUP })
    }
    if (costoCUP.isZero() && precioCUP.greaterThan(0) && p.cantidad > 0) {
      sinCosto.push({ nombre: p.nombre, categoria: p.categoria, precioCUP })
    }
  }

  const tabla = [...categorias.entries()]
    .map(([cat, e]) => ({ cat, ...e, margenCUP: e.precioCUP.minus(e.costoCUP) }))
    .sort((a, b) => b.margenCUP.comparedTo(a.margenCUP))
  const top = tabla.slice(0, 12)
  const margenTotal = precioTotal.minus(costoTotal)
  const margenPct = costoTotal.isZero() ? new Decimal(0) : d2(margenTotal.div(costoTotal).times(100))
  const peores = [...enPerdida].sort((a, b) => a.precioCUP.minus(a.costoCUP).comparedTo(b.precioCUP.minus(b.costoCUP))).slice(0, 8)

  const lineas: string[] = encabezado(ctx)
  lineas.push(
    `Valorización del stock a costo interno y a precio de venta, convertidos a CUP con las tasas vigentes (USD=${formatoNumero(tasas.USD)}, EUR=${formatoNumero(tasas.EUR)}). Solo productos (los ${unidadesServicios} servicios del catálogo no valorizan stock).`,
    `- Valor del stock a costo: ${formatoCUP(costoTotal)}`,
    `- Valor del stock a precio de venta: ${formatoCUP(precioTotal)}`,
    `- Margen bruto potencial (a valor de stock): ${formatoCUP(margenTotal)} (${formatoNumero(margenPct)}% sobre el costo)`
  )
  if (top.length > 0) {
    lineas.push('- Por categoría (ordenado por margen a valor de stock):')
    for (const t of top) {
      const pct = t.costoCUP.isZero() ? new Decimal(0) : d2(t.margenCUP.div(t.costoCUP).times(100))
      lineas.push(
        `    · ${t.cat}: ${t.sku} SKU / ${t.unidades} u — costo ${formatoCUP(t.costoCUP)} · precio ${formatoCUP(t.precioCUP)} · margen ${formatoCUP(t.margenCUP)} (${formatoNumero(pct)}%)`
      )
    }
  }
  lineas.push(
    `- Productos vendiéndose A PÉRDIDA (precio ≤ costo, con stock): ${enPerdida.length}`,
    `- Productos SIN costo registrado (costo 0 con precio > 0, con stock): ${sinCosto.length} — valor a precio ${formatoCUP(sinCosto.reduce((a, p) => a.add(p.precioCUP), new Decimal(0)))}`
  )
  if (peores.length > 0) {
    lineas.push('- Peores casos a pérdida:')
    peores.forEach((p, i) => {
      lineas.push(`    ${i + 1}. ${p.nombre} (${p.categoria}): precio ${formatoCUP(p.precioCUP)} vs costo ${formatoCUP(p.costoCUP)} (pierde ${formatoCUP(p.costoCUP.minus(p.precioCUP))} por unidad)`)
    })
  }

  return {
    titulo: tituloDe(ctx),
    digest: lineas.join('\n'),
    datos: {
      tasas: { USD: n(tasas.USD), EUR: n(tasas.EUR) },
      valorStockCostoCUP: n(costoTotal),
      valorStockPrecioCUP: n(precioTotal),
      margenCUP: n(margenTotal),
      margenPct: n(margenPct),
      serviciosEnCatalogo: unidadesServicios,
      categorias: top.map((t) => ({
        categoria: t.cat,
        sku: t.sku,
        unidades: t.unidades,
        costoCUP: n(t.costoCUP),
        precioCUP: n(t.precioCUP),
        margenCUP: n(t.margenCUP),
      })),
      enPerdida: enPerdida.length,
      sinCosto: sinCosto.length,
    },
  }
}

// ------------------------------------------------------------
// 5) GARANTÍAS Y DEVOLUCIONES (§6.5): tasa de fallas por técnico/producto
// ------------------------------------------------------------
async function calcularGarantias(ctx: ContextoReporte): Promise<ResultadoCalculo> {
  const filtroVenta = {
    fecha: { gte: ctx.desde, lt: ctx.hasta },
    ...(ctx.tallerId ? { tallerId: ctx.tallerId } : {}),
  }

  const [garantias, devoluciones, itemsPorOperario] = await Promise.all([
    db.garantia.findMany({
      where: { fechaReclamo: { gte: ctx.desde, lt: ctx.hasta } },
      select: {
        tipo: true,
        ventaItem: {
          select: {
            operario: { select: { nombre: true } },
            producto: { select: { nombre: true, categoria: true } },
            venta: { select: { tallerId: true } },
          },
        },
      },
    }),
    db.devolucion.findMany({
      where: {
        fecha: { gte: ctx.desde, lt: ctx.hasta },
        ...(ctx.tallerId ? { venta: { tallerId: ctx.tallerId } } : {}),
      },
      select: {
        motivo: true,
        totalCUP: true,
        items: { select: { cantidad: true, ventaItem: { select: { producto: { select: { nombre: true } } } } } },
      },
    }),
    db.ventaItem.groupBy({
      by: ['operarioId'],
      where: { venta: filtroVenta, operarioId: { not: null } },
      _sum: { cantidad: true },
    }),
  ])

  // Filtro de taller para garantías (viene por la venta del ítem).
  const garantiasFiltradas = garantias.filter((g) => !ctx.tallerId || g.ventaItem.venta.tallerId === ctx.tallerId)

  const talleres = await db.taller.findMany({ select: { id: true, nombre: true } })
  const nombreTaller = new Map(talleres.map((t) => [t.id, t.nombre]))

  // Tasa de fallas por técnico: garantías del período / unidades vendidas por él.
  const idsOperarios = itemsPorOperario.map((g) => g.operarioId).filter((x): x is string => x !== null)
  const operarios = await db.operario.findMany({
    where: idsOperarios.length ? { id: { in: idsOperarios } } : undefined,
    select: { id: true, nombre: true },
  })
  const nombreOperario = new Map(operarios.map((o) => [o.id, o.nombre]))
  const unidadesPorOperario = new Map<string, number>()
  for (const g of itemsPorOperario) unidadesPorOperario.set(g.operarioId!, D(g._sum.cantidad).toNumber())
  const garantiasPorOperario = new Map<string, number>()
  for (const g of garantiasFiltradas) {
    const nombre = g.ventaItem.operario?.nombre ?? 'Sin técnico asignado'
    garantiasPorOperario.set(nombre, (garantiasPorOperario.get(nombre) ?? 0) + 1)
  }
  const filasOperario = [...garantiasPorOperario.entries()]
    .map(([nombre, gar]) => {
      const idOp = operarios.find((o) => o.nombre === nombre)?.id
      const vendidas = idOp ? (unidadesPorOperario.get(idOp) ?? 0) : 0
      const tasa = vendidas > 0 ? d2(new Decimal(gar).div(vendidas).times(100)) : null
      return { nombre, garantias: gar, vendidas, tasa }
    })
    .sort((a, b) => b.garantias - a.garantias)

  // Por producto.
  const garantiasPorProducto = new Map<string, number>()
  for (const g of garantiasFiltradas) {
    const nombre = g.ventaItem.producto.nombre
    garantiasPorProducto.set(nombre, (garantiasPorProducto.get(nombre) ?? 0) + 1)
  }
  const topProductos = [...garantiasPorProducto.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)

  // Por tipo (REPARACION/REEMPLAZO).
  const porTipo = new Map<string, number>()
  for (const g of garantiasFiltradas) porTipo.set(g.tipo, (porTipo.get(g.tipo) ?? 0) + 1)

  // Devoluciones: totales, por motivo y por producto.
  const totalDevueltoCUP = devoluciones.reduce((a, d) => a.add(D(d.totalCUP)), new Decimal(0))
  const porMotivo = new Map<string, number>()
  const devueltasPorProducto = new Map<string, number>()
  for (const d of devoluciones) {
    porMotivo.set(d.motivo, (porMotivo.get(d.motivo) ?? 0) + 1)
    for (const it of d.items) {
      const nombre = it.ventaItem.producto.nombre
      devueltasPorProducto.set(nombre, (devueltasPorProducto.get(nombre) ?? 0) + it.cantidad)
    }
  }
  const topDevueltos = [...devueltasPorProducto.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)

  // Unidades netas del período (denominador global de la tasa de fallas).
  const itemsTotales = await db.ventaItem.aggregate({
    where: { venta: filtroVenta },
    _sum: { cantidad: true, cantidadDevuelta: true },
  })
  const netas = D(itemsTotales._sum.cantidad).minus(D(itemsTotales._sum.cantidadDevuelta))
  const tasaGlobal = netas.greaterThan(0) ? d2(new Decimal(garantiasFiltradas.length).div(netas).times(100)) : new Decimal(0)

  const lineas: string[] = encabezado(ctx)
  lineas.push(
    `- Garantías reclamadas en el período: ${garantiasFiltradas.length}`,
    `    · Por tipo: ${[...porTipo.entries()].map(([t, c]) => `${t}: ${c}`).join(' · ') || 'sin garantías'}`,
    `- Unidades netas vendidas en el período: ${formatoNumero(netas)}`,
    `- Tasa de fallas global: ${formatoNumero(tasaGlobal)}% (garantías / unidades netas)`,
    `- Devoluciones: ${devoluciones.length} por ${formatoCUP(totalDevueltoCUP)}`
  )
  if (filasOperario.length > 0) {
    lineas.push('- Garantías por técnico (tasa = garantías / unidades que vendió ese técnico en el período):')
    for (const f of filasOperario.slice(0, 8)) {
      lineas.push(
        `    · ${f.nombre}: ${f.garantias} garantías sobre ${formatoNumero(f.vendidas)} u — ${f.tasa === null ? 'sin ventas en el período (tasa no calculable)' : `${formatoNumero(f.tasa)}%`}`
      )
    }
  } else {
    lineas.push('- Garantías por técnico: ninguna en el período')
  }
  if (topProductos.length > 0) {
    lineas.push('- Productos con más garantías:')
    topProductos.forEach(([nombre, c], i) => lineas.push(`    ${i + 1}. ${nombre}: ${c}`))
  }
  if (devoluciones.length > 0) {
    lineas.push('- Devoluciones por motivo:')
    for (const [motivo, c] of [...porMotivo.entries()].sort((a, b) => b[1] - a[1])) lineas.push(`    · ${motivo}: ${c}`)
    if (topDevueltos.length > 0) {
      lineas.push('- Productos más devueltos (unidades):')
      topDevueltos.forEach(([nombre, c], i) => lineas.push(`    ${i + 1}. ${nombre}: ${c} u`))
    }
  } else {
    lineas.push('- Devoluciones del período: ninguna')
  }
  if (ctx.tallerId === null && garantiasFiltradas.length > 0) {
    lineas.push('- Nota: el alcance incluye todos los talleres; las cifras agregan ambos.')
  }

  return {
    titulo: tituloDe(ctx),
    digest: lineas.join('\n'),
    datos: {
      garantias: garantiasFiltradas.length,
      porTipo: Object.fromEntries(porTipo),
      unidadesNetas: n(netas),
      tasaGlobalPct: n(tasaGlobal),
      devoluciones: { cantidad: devoluciones.length, totalCUP: n(totalDevueltoCUP) },
      porTecnico: filasOperario.map((f) => ({ tecnico: f.nombre, garantias: f.garantias, vendidas: f.vendidas, tasaPct: f.tasa === null ? null : n(f.tasa) })),
      topProductos: topProductos.map(([nombre, c]) => ({ producto: nombre, garantias: c })),
      devueltasPorProducto: topDevueltos.map(([nombre, c]) => ({ producto: nombre, unidades: c })),
    },
  }
}

// ============================================================
// Prompt de redacción (la IA escribe el análisis, no las cifras)
// ============================================================
const SYSTEM_REDACTOR = `Eres un analista de negocios senior integrado en "Te Reparo", la aplicación de gestión de una cadena de talleres de reparación de móviles en Cuba. Redactas informes ejecutivos en español cubano sobrio y profesional, en markdown simple.

Reglas inviolables:
1. Usa EXCLUSIVAMENTE las cifras del bloque DATOS que te entrega el usuario. NO inventes números, NO recalcules, NO estimes valores que no estén ahí. Si un dato falta, no lo menciones o di que no está registrado.
2. Los porcentajes y totales YA vienen calculados: transmítelos tal cual.
3. Estructura obligatoria, con estos encabezados exactos en este orden:
## Resumen ejecutivo
De 3 a 5 frases con lo esencial del período (qué pasó, magnitudes clave).
## Hallazgos
Viñetas concretas con cifras: tendencias, concentraciones, qué funcionó.
## Anomalías
Lo que no cuadra (caídas, concentraciones extremas, datos sin registrar, pérdidas). Si no hay, dilo expresamente.
## Recomendaciones
Lista numerada, accionable y específica para el dueño del negocio, derivada de los datos.
4. Tono directo y útil, sin relleno ni florituras. Puedes usar negritas y tablas markdown cuando aporten claridad.
5. No cites datos personales de clientes; operarios y vendedores pueden citarse por nombre.`

export function promptRedaccion(resultado: ResultadoCalculo): { system: string; user: string } {
  return {
    system: SYSTEM_REDACTOR,
    user: `Redacte el informe siguiente en markdown, cumpliendo la estructura obligatoria.\n\n${resultado.digest}`,
  }
}
