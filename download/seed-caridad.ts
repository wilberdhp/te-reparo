import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

// Carga en el taller La Caridad el catálogo del taller República, desde
// prisma/productos-caridad.json (el JSON de República adaptado — ver
// scripts/generar-json-caridad.ts):
//
//  · Mismos productos con el mismo código de barras SIN GUION (REP000001).
//    Se mantienen los mismos códigos en ambos talleres: las unicidades son
//    por taller y la app filtra siempre por taller activo, así que una misma
//    etiqueta sirve en los dos locales.
//  · cantidad: 0 (el stock físico es de cada taller; en La Caridad se ajusta
//    luego con entradas o el recuento físico).
//
// Ejecutar con: bun run db:seed-caridad
//
// Re-ejecutable: no sobrescribe productos ya creados en La Caridad (salta
// los que existan por código, o por categoría+nombre si se cargaron a mano).
// No toca el taller República ni las ventas/movimientos existentes.
//
// Orden recomendado en producción (para que ambos talleres queden iguales):
//   bun run db:seed                  # talleres, operarios e inventario República
//   bun run db:seed-micas            # recuento de micas (solo República)
//   bun run db:actualizar-codigos    # REP-000001 → REP000001 en República
//   bun run db:seed-caridad          # catálogo completo en La Caridad (este script)
//   bun run db:actualizar-pago-operario  # VENTA → PORCENTAJE/1.5 en ambos talleres

type ProductoSeed = {
  codigoInterno: string
  codigoBarras: string
  categoria: string
  nombre: string
  tipo: string
  cantidad: number
  costo: number
  unidad: string
  stockMinimo: number
  precio: number
  monedaPrecio: string
  pagoOperarioTipo: string
  pagoOperarioValor: number
  garantiaDias: number
}

const CARIDAD_ID = 'taller-lacaridad'

async function main() {
  const caridad = await db.taller.findUnique({ where: { id: CARIDAD_ID } })
  if (!caridad) {
    throw new Error('No existe el taller "taller-lacaridad". Ejecute antes: bun run db:seed')
  }

  // ---------- Catálogo para La Caridad (desde el JSON) ----------
  const rutaJson = join(dirname(fileURLToPath(import.meta.url)), 'productos-caridad.json')
  const { taller: tallerJson, productos } = JSON.parse(readFileSync(rutaJson, 'utf-8')) as {
    taller: string
    productos: ProductoSeed[]
  }
  if (tallerJson !== caridad.nombre) {
    throw new Error(`El JSON de productos pertenece a "${tallerJson}", pero el seed esperaba "${caridad.nombre}"`)
  }

  // Duplicados: por código (re-ejecución) o por categoría+nombre (cargado a mano).
  const existentes = await db.producto.findMany({
    where: { tallerId: caridad.id },
    select: { codigoInterno: true, categoria: true, nombre: true },
  })
  const porCodigo = new Set(existentes.map((p) => p.codigoInterno))
  const porNombre = new Set(existentes.map((p) => `${p.categoria}||${p.nombre}`))

  let creados = 0
  let saltadosCodigo = 0
  let saltadosNombre = 0
  for (const p of productos) {
    if (porCodigo.has(p.codigoInterno)) {
      saltadosCodigo++
      continue
    }
    if (porNombre.has(`${p.categoria}||${p.nombre}`)) {
      saltadosNombre++
      continue
    }
    await db.producto.create({
      data: { ...p, cantidad: 0, tallerId: caridad.id, activo: true }, // sin stock inicial
    })
    creados++
  }

  const total = await db.producto.count({ where: { tallerId: caridad.id } })
  console.log(`Catálogo de ${caridad.nombre} (JSON: ${productos.length} productos)`)
  console.log(`  Creados: ${creados}`)
  if (saltadosCodigo) console.log(`  Saltados: ${saltadosCodigo} ya existían con el mismo código`)
  if (saltadosNombre) console.log(`  Saltados: ${saltadosNombre} ya existían con la misma categoría+nombre`)
  console.log(`  Total en ${caridad.nombre}: ${total}`)
  if (creados > 0) {
    console.log(`  Ejemplos: ${productos.slice(0, 3).map((p) => `${p.codigoInterno} ${p.nombre.slice(0, 25)}`).join(' · ')}`)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
