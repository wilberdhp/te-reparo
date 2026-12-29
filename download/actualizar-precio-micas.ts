import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

// Pone precio a todas las micas del inventario (2026-11-21):
//   · Micas de hidrogel  → 8 USD
//   · Micas de cristal   → 3 USD (mica glass, mica de cámara y cristal de cámara)
//
// Ejecutar con: bun run db:actualizar-precio-micas
//
// Se aplica en AMBOS talleres (República y La Caridad) para que el catálogo
// siga idéntico; solo cambia precio y moneda (USD), ni stock ni movimientos.
// Re-ejecutable: la segunda vez no encuentra nada que cambiar.
//
// Familias cubiertas (categorías MICAS y CRISTAL DE CAMARA):
//   · "MICA HIDROGEL …"               → 8 USD
//   · "MICA GLASS …"                  → 3 USD
//   · "MICA GLASS VARIADA (SIN CLASIFICAR)" → 3 USD
//   · "MICA DE CAMARA …"              → 3 USD (también son de cristal)
//   · categoría CRISTAL DE CAMARA     → 3 USD

const PRECIO_HIDROGEL = 8
const PRECIO_CRISTAL = 3
const TALLERES = ['taller-republica', 'taller-lacaridad']

async function main() {
  const talleres = await db.taller.findMany({ where: { id: { in: TALLERES } } })
  if (talleres.length !== TALLERES.length) {
    throw new Error('Faltan talleres. Ejecute antes: bun run db:seed')
  }

  for (const taller of talleres) {
    const micas = await db.producto.findMany({
      where: { tallerId: taller.id, categoria: { in: ['MICAS', 'CRISTAL DE CAMARA'] } },
      orderBy: { nombre: 'asc' },
    })

    let hidrogel = 0
    let glass = 0
    let camara = 0
    let cristalCamara = 0
    let cambiados = 0

    for (const p of micas) {
      const esHidrogel = p.nombre.startsWith('MICA HIDROGEL')
      const precio = esHidrogel ? PRECIO_HIDROGEL : PRECIO_CRISTAL
      if (esHidrogel) hidrogel++
      else if (p.categoria === 'CRISTAL DE CAMARA') cristalCamara++
      else if (p.nombre.startsWith('MICA DE CAMARA')) camara++
      else glass++

      if (String(p.precio) !== String(precio) || p.monedaPrecio !== 'USD') {
        await db.producto.update({ where: { id: p.id }, data: { precio, monedaPrecio: 'USD' } })
        cambiados++
        console.log(`$ ${p.codigoInterno}  ${p.nombre}  ${p.precio} → ${precio} USD`)
      }
    }

    console.log(`\nResumen en ${taller.nombre}: ${micas.length} micas`)
    console.log(`  Hidrogel → ${PRECIO_HIDROGEL} USD: ${hidrogel}`)
    console.log(`  Cristal → ${PRECIO_CRISTAL} USD: ${glass + camara + cristalCamara} (glass ${glass} · mica de cámara ${camara} · cristal de cámara ${cristalCamara})`)
    console.log(`  Precios cambiados: ${cambiados} (el resto ya estaba bien)`)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
