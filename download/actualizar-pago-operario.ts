import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

// Fija el pago al operario de todos los productos de tipo VENTA:
//   pagoOperarioTipo: PORCENTAJE · pagoOperarioValor: 1.5
//
// Ejecutar con: bun run db:actualizar-pago-operario
//
// Qué significa (ver src/lib/pagos.ts): por cada línea vendida con operario
// asignado, el pago = (subtotalCUP − costo interno de la línea) × 1.5 / 100,
// es decir, el 1,5 % de la ganancia de la línea (nunca negativo). Los
// servicios (SERVICIO_ELECTRONICA / SERVICIO_INFORMATICA) no se tocan.
//
// Re-ejecutable: siempre deja esos valores en los productos de tipo VENTA.

const TIPO = 'PORCENTAJE'
const VALOR = 1.5

async function main() {
  const total = await db.producto.count({ where: { tipo: 'VENTA' } })
  if (total === 0) {
    console.log('No hay productos de tipo VENTA.')
    return
  }

  const distribucion = await db.producto.groupBy({
    by: ['pagoOperarioTipo'],
    where: { tipo: 'VENTA' },
    _count: { _all: true },
  })
  console.log(`Productos de tipo VENTA: ${total}`)
  for (const g of distribucion) {
    console.log(`  antes: ${g._count._all} con pagoOperarioTipo=${g.pagoOperarioTipo}`)
  }

  const r = await db.producto.updateMany({
    where: { tipo: 'VENTA' },
    data: { pagoOperarioTipo: TIPO, pagoOperarioValor: VALOR },
  })
  console.log(`\nActualizados a ${TIPO} / ${VALOR}: ${r.count}`)

  const verificacion = await db.producto.count({
    where: { tipo: 'VENTA', pagoOperarioTipo: TIPO, pagoOperarioValor: VALOR },
  })
  console.log(`Verificación: ${verificacion}/${total} productos VENTA con ${TIPO} / ${VALOR}`)

  const servicios = await db.producto.count({ where: { tipo: { not: 'VENTA' } } })
  console.log(`Productos de otro tipo (no tocados): ${servicios}`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
