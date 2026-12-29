import { PrismaClient } from '@prisma/client'
import type { Producto } from '@prisma/client'

const db = new PrismaClient()

// Copia el catálogo COMPLETO del taller República al taller La Caridad (2026-11-24).
// Ejecutar con: bun run db:sincronizar-caridad
//
// Para cada producto de República:
//  · Si no existe en La Caridad (por código interno) → se crea con TODOS los
//    datos iguales excepto la cantidad, que queda en 0 (sin movimientos).
//  · Si ya existe → se actualizan todos los datos del catálogo para que sean
//    iguales a los de República: precio, moneda, categoría, nombre, tipo,
//    costo, unidad, stock mínimo, pago al operario, garantía, activo y
//    código de barras. La cantidad en La Caridad queda en 0: si tuviera
//    stock, se pone a 0 y queda registrado con un movimiento AJUSTE.
//
// Los productos que existan SOLO en La Caridad no se tocan (se listan al
// final para revisarlos). Re-ejecutable: la segunda vez no hay nada que
// copiar ni actualizar.
//
// A diferencia de db:seed-caridad (que carga el archivo JSON estático
// productos-caridad.json y solo crea los que faltan), este script copia el
// estado ACTUAL de la BD de República y también corrige los que ya existen:
// sirve para dejar La Caridad idéntica después de recuentos o cambios de
// precios.

const REPUBLICA_ID = 'taller-republica'
const CARIDAD_ID = 'taller-lacaridad'

// Datos del catálogo que se copian tal cual (todo menos la cantidad, que
// siempre queda en 0 en La Caridad, y el taller/id/fechas).
const datosCatalogo = (r: Producto) => ({
  codigoBarras: r.codigoBarras,
  categoria: r.categoria,
  nombre: r.nombre,
  tipo: r.tipo,
  costo: r.costo,
  unidad: r.unidad,
  stockMinimo: r.stockMinimo,
  precio: r.precio,
  monedaPrecio: r.monedaPrecio,
  pagoOperarioTipo: r.pagoOperarioTipo,
  pagoOperarioValor: r.pagoOperarioValor,
  garantiaDias: r.garantiaDias,
  activo: r.activo,
})

// Campos que difieren entre el gemelo de La Caridad y el original (solo para el log).
const camposDiferentes = (a: Producto, b: Producto): string[] => {
  const d: string[] = []
  if (a.codigoBarras !== b.codigoBarras) d.push('codigoBarras')
  if (a.categoria !== b.categoria) d.push('categoria')
  if (a.nombre !== b.nombre) d.push('nombre')
  if (a.tipo !== b.tipo) d.push('tipo')
  if (String(a.costo) !== String(b.costo)) d.push('costo')
  if (a.unidad !== b.unidad) d.push('unidad')
  if (a.stockMinimo !== b.stockMinimo) d.push('stockMinimo')
  if (String(a.precio) !== String(b.precio)) d.push('precio')
  if (a.monedaPrecio !== b.monedaPrecio) d.push('monedaPrecio')
  if (a.pagoOperarioTipo !== b.pagoOperarioTipo) d.push('pagoOperarioTipo')
  if (String(a.pagoOperarioValor) !== String(b.pagoOperarioValor)) d.push('pagoOperarioValor')
  if (a.garantiaDias !== b.garantiaDias) d.push('garantiaDias')
  if (a.activo !== b.activo) d.push('activo')
  return d
}

async function main() {
  const republica = await db.taller.findUnique({ where: { id: REPUBLICA_ID } })
  const caridad = await db.taller.findUnique({ where: { id: CARIDAD_ID } })
  if (!republica || !caridad) {
    throw new Error('Faltan los talleres. Ejecute antes: bun run db:seed')
  }

  const origen = await db.producto.findMany({ where: { tallerId: republica.id }, orderBy: { codigoInterno: 'asc' } })
  const destino = await db.producto.findMany({ where: { tallerId: caridad.id } })
  const porCodigo = new Map(destino.map((p) => [p.codigoInterno, p]))
  const porBarras = new Map(destino.map((p) => [p.codigoBarras, p]))

  let creados = 0
  let actualizados = 0
  let puestosACero = 0
  let conflictos = 0

  for (const r of origen) {
    const gemelo = porCodigo.get(r.codigoInterno)

    if (!gemelo) {
      // Crear en La Caridad con cantidad 0.
      const choca = porBarras.get(r.codigoBarras)
      if (choca) {
        console.log(`! ${r.codigoInterno}  ${r.nombre}  NO se crea: el código de barras ya lo tiene ${choca.codigoInterno} (${choca.nombre})`)
        conflictos++
        continue
      }
      await db.producto.create({ data: { tallerId: caridad.id, codigoInterno: r.codigoInterno, cantidad: 0, ...datosCatalogo(r) } })
      creados++
      console.log(`+ ${r.codigoInterno}  ${r.nombre}`)
      continue
    }

    // Ya existe: igualar el catálogo campo a campo.
    const cambios = camposDiferentes(gemelo, r)
    if (cambios.length > 0) {
      await db.producto.update({ where: { id: gemelo.id }, data: datosCatalogo(r) })
      actualizados++
      console.log(`~ ${gemelo.codigoInterno}  ${gemelo.nombre}  (${cambios.join(', ')})`)
    }

    // La cantidad en La Caridad siempre queda en 0.
    if (gemelo.cantidad !== 0) {
      await db.producto.update({ where: { id: gemelo.id }, data: { cantidad: 0 } })
      await db.movimientoInventario.create({
        data: {
          productoId: gemelo.id,
          tipo: 'AJUSTE',
          cantidad: -gemelo.cantidad,
          nota: `Sincronización de catálogo con ${republica.nombre} — stock puesto a 0`,
        },
      })
      puestosACero++
      console.log(`0 ${gemelo.codigoInterno}  ${gemelo.nombre}  stock ${gemelo.cantidad} → 0`)
    }
  }

  // Productos que solo están en La Caridad: no se tocan, se listan.
  const codigosOrigen = new Set(origen.map((p) => p.codigoInterno))
  const extras = destino.filter((p) => !codigosOrigen.has(p.codigoInterno))

  console.log(`\nResumen de la copia ${republica.nombre} → ${caridad.nombre}:`)
  console.log(`  ${origen.length} productos en ${republica.nombre} · ${creados} creados · ${actualizados} actualizados`)
  console.log(`  ${puestosACero} con stock puesto a 0 · ${conflictos} no creados por conflicto de código de barras`)
  console.log(`  ${destino.length} productos tenía ${caridad.nombre} antes de la copia`)
  if (extras.length) {
    console.log(`\nProductos que SOLO existen en ${caridad.nombre} (no se tocan):`)
    extras.forEach((p) => console.log(`  ${p.codigoInterno}  stock=${p.cantidad}  ${p.nombre}`))
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
