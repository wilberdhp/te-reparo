import { PrismaClient } from '@prisma/client'
import { RECUENTO, CONSOLIDAR, NUEVOS } from '../prisma/actualizar-covers'

const db = new PrismaClient()

// Verificación del recuento de covers y los precios de micas (2026-11-21).
// Comprueba en la BD lo que debieron dejar db:actualizar-covers y
// db:actualizar-precio-micas. Ejecutar: bun scripts/verificar-covers-micas.ts

const REP = 'taller-republica'
const CAR = 'taller-lacaridad'
let errores = 0
const mal = (msg: string) => {
  errores++
  console.log(`  ✗ ${msg}`)
}

async function main() {
  // ---------- 1) Covers en República: cantidad exacta + precio 7 ----------
  console.log('=== Covers — República (cantidad exacta y precio 7 USD) ===')
  const coversRep = await db.producto.findMany({ where: { tallerId: REP, categoria: 'COVERS' } })
  const repPorCodigo = new Map(coversRep.map((p) => [p.codigoInterno, p]))
  let okCantidad = 0
  for (const [codigo, contado] of RECUENTO) {
    const p = repPorCodigo.get(codigo)
    if (!p) { mal(`${codigo} no existe`); continue }
    if (p.cantidad === contado) okCantidad++
    else mal(`${codigo} ${p.nombre}: cantidad ${p.cantidad}, esperaba ${contado}`)
    if (String(p.precio) !== '7' || p.monedaPrecio !== 'USD') mal(`${codigo} ${p.nombre}: precio ${p.precio} ${p.monedaPrecio}, esperaba 7 USD`)
  }
  console.log(`  Cantidad exacta: ${okCantidad}/${RECUENTO.length} · precio 7 USD comprobado en los ${RECUENTO.length}`)

  let okConsolidados = 0
  for (const [codigo, canonico] of CONSOLIDAR) {
    const p = repPorCodigo.get(codigo)
    if (!p) { mal(`consolidado ${codigo} no existe`); continue }
    if (p.cantidad === 0) okConsolidados++
    else mal(`consolidado ${codigo} ${p.nombre}: cantidad ${p.cantidad}, esperaba 0 (canónico ${canonico})`)
  }
  console.log(`  Consolidados en 0: ${okConsolidados}/${CONSOLIDAR.length}`)

  const repPorNombre = new Map(coversRep.map((p) => [p.nombre, p]))
  let okNuevos = 0
  for (const [nombre, contado] of NUEVOS) {
    const p = repPorNombre.get(nombre)
    if (!p) { mal(`nuevo "${nombre}" no existe`); continue }
    if (p.cantidad === contado && String(p.precio) === '7' && p.monedaPrecio === 'USD') okNuevos++
    else mal(`nuevo ${p.codigoInterno} ${nombre}: stock ${p.cantidad}/${contado}, precio ${p.precio}`)
  }
  console.log(`  Covers nuevos correctos: ${okNuevos}/${NUEVOS.length}`)

  // Los únicos nombres repetidos deben ser los pares consolidado/canónico.
  const veces = new Map<string, number>()
  coversRep.forEach((p) => veces.set(p.nombre, (veces.get(p.nombre) ?? 0) + 1))
  const repetidos = [...veces.entries()].filter(([, n]) => n > 1).map(([nombre]) => nombre)
  const esperados = new Set(
    CONSOLIDAR.map(([dup]) => repPorCodigo.get(dup)?.nombre).filter(Boolean) as string[],
  )
  const inesperados = repetidos.filter((n) => !esperados.has(n))
  console.log(`  Nombres repetidos: ${repetidos.length} (los ${esperados.size} pares consolidados${inesperados.length ? ` · ⚠ inesperados: ${inesperados.join('; ')}` : ''})`)
  inesperados.forEach((n) => mal(`nombre repetido inesperado: ${n}`))
  console.log(`  Total covers República: ${coversRep.length} (esperado 183 = 169 + 14)`)

  // ---------- 2) La Caridad: gemelos de covers, precio 7 y stock 0 ----------
  console.log('=== Covers — La Caridad (gemelos, precio 7 USD, stock 0) ===')
  const coversCar = await db.producto.findMany({ where: { tallerId: CAR, categoria: 'COVERS' } })
  const carPorCodigo = new Map(coversCar.map((p) => [p.codigoInterno, p]))
  let okGemelos = 0
  for (const [codigo] of [...RECUENTO, ...CONSOLIDAR]) {
    const g = carPorCodigo.get(codigo)
    if (g && String(g.precio) === '7' && g.monedaPrecio === 'USD') okGemelos++
    else mal(`${codigo} en La Caridad: ${g ? `precio ${g.precio}` : 'no existe'}`)
  }
  const conStock = coversCar.filter((p) => p.cantidad !== 0).length
  console.log(`  Referenciados con precio 7: ${okGemelos}/${RECUENTO.length + CONSOLIDAR.length} · con stock: ${conStock} (esperado 0)`)
  console.log(`  Total covers La Caridad: ${coversCar.length} (esperado 183)`)

  // ---------- 3) Micas: hidrogel 8 USD, cristal 3 USD, ambos talleres ----------
  console.log('=== Micas — precios por taller ===')
  for (const [tallerId, nombre] of [[REP, 'República'], [CAR, 'La Caridad']] as const) {
    const micas = await db.producto.findMany({
      where: { tallerId, categoria: { in: ['MICAS', 'CRISTAL DE CAMARA'] } },
    })
    let hidrogel = 0
    let hidrogelOk = 0
    let cristal = 0
    let cristalOk = 0
    for (const p of micas) {
      if (p.nombre.startsWith('MICA HIDROGEL')) {
        hidrogel++
        if (String(p.precio) === '8' && p.monedaPrecio === 'USD') hidrogelOk++
        else mal(`${tallerId} ${p.codigoInterno} ${p.nombre}: ${p.precio}, esperaba 8 USD`)
      } else {
        cristal++
        if (String(p.precio) === '3' && p.monedaPrecio === 'USD') cristalOk++
        else mal(`${tallerId} ${p.codigoInterno} ${p.nombre}: ${p.precio}, esperaba 3 USD`)
      }
    }
    console.log(`  ${nombre}: hidrogel ${hidrogelOk}/${hidrogel} a 8 USD · cristal ${cristalOk}/${cristal} a 3 USD (total ${micas.length})`)
  }

  console.log(errores === 0 ? '\n✓ TODO CORRECTO' : `\n✗ ${errores} problema(s)`)
  if (errores > 0) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
