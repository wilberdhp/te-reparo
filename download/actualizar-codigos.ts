import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

// Quita el guion de los códigos de TODOS los productos de TODOS los talleres:
//   REP-000001 → REP000001
//
// Ejecutar con: bun run db:actualizar-codigos
//
// Reglas:
//  · Solo toca productos cuyo codigoInterno contiene un guion (re-ejecutable:
//    la segunda vez no encuentra ninguno y no hace nada).
//  · codigoBarras solo se actualiza si era idéntico al codigoInterno (en este
//    sistema siempre van sincronizados). Si un producto tiene un código de
//    barras propio (p. ej. un EAN real escaneado), se conserva tal cual.
//  · Si el código sin guion ya existe en el taller (alguien lo creó así a
//    mano), ese producto se salta y se avisa para revisarlo; nada rompe la
//    restricción de unicidad (tallerId + codigoInterno / codigoBarras).
//
// Nota: seed-micas.ts ya es compatible con ambos formatos (detecta si el
// correlativo mayor lleva guion y genera los nuevos códigos en ese formato).

async function main() {
  const talleres = await db.taller.findMany({ select: { id: true, nombre: true } })
  let actualizados = 0
  let sinGuionYa = 0
  const saltados: string[] = []

  for (const taller of talleres) {
    const productos = await db.producto.findMany({
      where: { tallerId: taller.id },
      select: { id: true, codigoInterno: true, codigoBarras: true },
      orderBy: { codigoInterno: 'asc' },
    })
    if (productos.length === 0) continue

    // Estado vivo de los códigos del taller para detectar colisiones.
    const internos = new Set(productos.map((p) => p.codigoInterno))
    const barras = new Set(productos.map((p) => p.codigoBarras))

    for (const p of productos) {
      if (!p.codigoInterno.includes('-')) {
        sinGuionYa++
        continue
      }
      const nuevoInterno = p.codigoInterno.replaceAll('-', '')
      // Barras solo si va sincronizado con el interno (si no, no se toca).
      const nuevoBarras = p.codigoBarras === p.codigoInterno ? nuevoInterno : p.codigoBarras

      internos.delete(p.codigoInterno)
      barras.delete(p.codigoBarras)
      if (internos.has(nuevoInterno) || barras.has(nuevoBarras)) {
        saltados.push(`${taller.nombre}: ${p.codigoInterno} → ${nuevoInterno} (ya existe, revisar a mano)`)
        internos.add(p.codigoInterno)
        barras.add(p.codigoBarras)
        continue
      }

      await db.producto.update({
        where: { id: p.id },
        data: { codigoInterno: nuevoInterno, codigoBarras: nuevoBarras },
      })
      internos.add(nuevoInterno)
      barras.add(nuevoBarras)
      actualizados++
      if (actualizados <= 3) {
        console.log(`  ej.: ${p.codigoInterno} → ${nuevoInterno}`)
      }
    }
  }

  console.log(`\nCódigos actualizados (sin guion): ${actualizados}`)
  console.log(`Productos que ya estaban sin guion: ${sinGuionYa}`)
  if (saltados.length) {
    console.log(`Saltados por colisión: ${saltados.length}`)
    for (const s of saltados) console.log(`  ! ${s}`)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
