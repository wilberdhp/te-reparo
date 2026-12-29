import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

// Verificación del catálogo copiado a La Caridad (seed-caridad.ts).
async function main() {
  const REP = 'taller-republica'
  const CAR = 'taller-lacaridad'

  const totalCaridad = await db.producto.count({ where: { tallerId: CAR } })
  const conGuion = await db.producto.count({
    where: { tallerId: CAR, OR: [{ codigoInterno: { contains: '-' } }, { codigoBarras: { contains: '-' } }] },
  })
  const conStock = await db.producto.count({ where: { tallerId: CAR, cantidad: { not: 0 } } })

  // ¿Cada producto de La Caridad tiene su gemelo de República (mismo código y catálogo)?
  const caridad = await db.producto.findMany({
    where: { tallerId: CAR },
    select: { codigoInterno: true, codigoBarras: true, nombre: true, categoria: true, tipo: true, cantidad: true, precio: true, monedaPrecio: true, costo: true, unidad: true, stockMinimo: true, pagoOperarioTipo: true, pagoOperarioValor: true, garantiaDias: true, activo: true },
  })
  const rep = await db.producto.findMany({
    where: { tallerId: REP },
    select: { codigoInterno: true, nombre: true, categoria: true, tipo: true, precio: true, monedaPrecio: true, costo: true, unidad: true, stockMinimo: true, pagoOperarioTipo: true, pagoOperarioValor: true, garantiaDias: true, activo: true },
  })
  const repPorCodigo = new Map(rep.map((p) => [p.codigoInterno, p]))

  let gemelos = 0
  let diferencias: string[] = []
  for (const c of caridad) {
    const r = repPorCodigo.get(c.codigoInterno)
    if (!r) { diferencias.push(`${c.codigoInterno}: sin gemelo en República`); continue }
    const campos: Array<[string, unknown, unknown]> = [
      ['nombre', c.nombre, r.nombre],
      ['categoria', c.categoria, r.categoria],
      ['tipo', c.tipo, r.tipo],
      ['precio', String(c.precio), String(r.precio)],
      ['monedaPrecio', c.monedaPrecio, r.monedaPrecio],
      ['costo', String(c.costo), String(r.costo)],
      ['unidad', c.unidad, r.unidad],
      ['stockMinimo', String(c.stockMinimo), String(r.stockMinimo)],
      ['pagoOperarioTipo', c.pagoOperarioTipo, r.pagoOperarioTipo],
      ['pagoOperarioValor', String(c.pagoOperarioValor), String(r.pagoOperarioValor)],
      ['garantiaDias', String(c.garantiaDias), String(r.garantiaDias)],
      ['activo', c.activo, r.activo],
    ]
    const dif = campos.filter(([, a, b]) => a !== b).map(([n]) => n)
    if (dif.length === 0) gemelos++
    else diferencias.push(`${c.codigoInterno}: difiere en ${dif.join(',')}`)
  }

  const porTipo = await db.producto.groupBy({ by: ['tipo'], where: { tallerId: CAR }, _count: { _all: true } })
  const barrasSincronizados = caridad.filter((c) => c.codigoBarras === c.codigoInterno).length
  const muestra = caridad.slice(0, 3).map((c) => `${c.codigoInterno} ${c.nombre.slice(0, 28)} stock=${c.cantidad} ${c.pagoOperarioTipo}/${c.pagoOperarioValor}`)

  console.log(`Productos en La Caridad: ${totalCaridad}`)
  console.log(`Con guion (interno o barras): ${conGuion}`)
  console.log(`Con stock != 0: ${conStock}`)
  console.log(`Código de barras sincronizado con interno: ${barrasSincronizados}/${totalCaridad}`)
  console.log(`Gemelos exactos con República (catálogo idéntico): ${gemelos}/${totalCaridad}`)
  if (diferencias.length) diferencias.slice(0, 5).forEach((d) => console.log(`  ! ${d}`))
  console.log('Por tipo:', porTipo.map((g) => `${g.tipo}=${g._count._all}`).join(' · '))
  muestra.forEach((m) => console.log(`  ${m}`))
}

main().catch((e) => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
