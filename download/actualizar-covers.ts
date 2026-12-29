import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

// Recuento físico de covers (fundas para móviles) — Te Reparo República (2026-11-21).
// Ejecutar con: bun run db:actualizar-covers
//
// Qué hace:
//  · Cantidades EXACTAS (no se suma ni se resta): cantidad := valor contado.
//    Cada cambio queda registrado con un movimiento AJUSTE (delta con signo,
//    igual que hace la app y el recuento de micas). Si ya coincide, no toca nada.
//  · Todos los covers de la lista quedan a precio 7 USD (precio=7, moneda=USD).
//  · Duplicados consolidados: hay modelos con dos productos (dos generaciones
//    de nombres, p. ej. "COVER SAMSUNG A15" y "COVER DE SAMSUNG A15"); la
//    cuenta pasa al código canónico y el duplicado queda en 0.
//  · Covers que no existían se crean con código correlativo (REP001440…).
//  · En La Caridad (catálogo gemelo): se crean los covers nuevos con
//    cantidad 0 y se aplica el mismo precio 7; el stock físico no se toca.
//  · Re-ejecutable: la segunda vez no hay deltas ni precios que cambiar, y
//    los covers nuevos ya creados no se duplican (se comprueba por nombre).
//
// Líneas del recuento que NO se aplicaron (ver listado al final): se
// muestran en el resumen para revisarlas con el encargado.

const REPUBLICA_ID = 'taller-republica'
const CARIDAD_ID = 'taller-lacaridad'
const PRECIO = 7
const NOTA = 'Recuento físico de covers 2026-11-21'

// [código del producto, cantidad exacta contada] — la línea original entre comentarios
export const RECUENTO: Array<[string, number]> = [
  // ---------- Samsung ----------
  ['REP000139', 8], // "Samsung Galaxy A03 y A04e" (producto: A03/A04E)
  ['REP000140', 2], // A03s
  ['REP000141', 2], // A05
  ['REP000142', 4], // A06
  ['REP000143', 1], // A07
  ['REP000144', 1], // A10
  ['REP000145', 3], // A11
  ['REP000146', 5], // A12
  ['REP000147', 12], // A13 4g
  ['REP000148', 6], // A14 (producto: A14 5G, único A14 del inventario)
  ['REP000149', 2], // A15 — consolida REP001347
  ['REP001346', 3], // A17 — consolida REP001353
  ['REP000150', 1], // A20s
  ['REP001349', 1], // A26
  ['REP001348', 1], // A27
  ['REP000152', 2], // "A34 y A54" (producto: A34 5G; A54 tiene su propia línea)
  ['REP000153', 5], // "A35 y A55" — consolida REP001350
  ['REP000154', 10], // "A36 - 2u" + "A56 - 8u" (producto: A36/A56, mismo cover)
  ['REP000155', 5], // A37 5g — consolida REP001351
  ['REP000156', 1], // A53 5g
  ['REP000157', 2], // A54 — consolida REP001352
  ['REP000158', 2], // A57
  ['REP000159', 4], // A71
  ['REP000160', 1], // "S20ultra o S11 Plus" (producto: S20 ULTRA)
  ['REP000162', 1], // S21 Fe
  ['REP000163', 5], // S21 ultra
  ['REP000164', 3], // S23
  ['REP000165', 4], // S23 Plus (producto: "S23 PLUS.")
  ['REP000166', 3], // S23 Ultra

  // ---------- iPhone ----------
  ['REP000114', 3], // iPhone 6
  ['REP000115', 3], // iPhone 6s Plus
  ['REP000116', 4], // "7Plus y 8 Plus" (producto: 7PLUS)
  ['REP000117', 5], // Xs Max
  ['REP000118', 2], // iPhone 11 Pro Max (producto: "11PRO MAX")
  ['REP000119', 3], // iPhone 12
  ['REP000120', 2], // iPhone 12 Pro Max
  ['REP000121', 1], // iPhone 13
  ['REP000122', 3], // iPhone 13 Pro
  ['REP000123', 32], // iPhone 14
  ['REP000124', 52], // iPhone 14 Max
  ['REP000126', 63], // iPhone 14 Pro
  ['REP000127', 29], // iPhone 14 Pro Max
  ['REP000128', 11], // iPhone 15
  ['REP000131', 1], // iPhone 15 Pro Max
  ['REP000132', 6], // iPhone 16
  ['REP000133', 3], // iPhone 16 Pro Max
  ['REP000134', 1], // iPhone 17
  ['REP000135', 1], // iPhone 17 Pro
  ['REP000136', 1], // iPhone 17 Air
  ['REP000137', 10], // iPhone 18 Pro
  ['REP000138', 2], // iPhone 18 Pro Max

  // ---------- Motorola ----------
  ['REP000073', 1], // EDGE 50 Fusion — consolida REP001358
  ['REP001355', 1], // G35
  ['REP001356', 3], // G54
  ['REP000079', 2], // "G84 - 1u" + "G84 5g - 1u" (mismo teléfono)
  ['REP000083', 1], // G86
  ['REP000082', 1], // G51
  ['REP000074', 2], // "EDGE 50 Noe 5g" (producto: EDGE 50 NEO)
  ['REP000081', 2], // RAZR 50
  ['REP000080', 1], // RAZR 40
  ['REP000075', 1], // E7 Power
  ['REP000077', 2], // G73 5g (producto: G73)
  ['REP000078', 6], // G72
  ['REP000071', 6], // G53 5G
  ['REP000072', 3], // G50
  ['REP001354', 8], // G55
  ['REP000065', 10], // E40
  ['REP000066', 3], // "40 Neo" (producto: E40 NEO)
  ['REP000067', 3], // G71
  ['REP000068', 2], // EDGE40 (producto: EDGE 40)
  ['REP000069', 5], // G34
  ['REP000061', 6], // G22
  ['REP000063', 1], // G14
  ['REP000064', 1], // G9 Plus
  ['REP000062', 2], // "G60 y G60s"
  ['REP000060', 19], // "G10, G20 y G30"
  ['REP000059', 2], // "G9 Player" (producto: G9)
  ['REP000056', 12], // "G04 y G24"
  ['REP000057', 2], // "Motorola 05" (producto: G05)

  // ---------- Xiaomi / Redmi / Poco ----------
  ['REP000108', 2], // Redmi Note 9 (producto: XIAOMI NOTE 9)
  ['REP000107', 3], // Redmi 10
  ['REP000105', 20], // Redmi Note 10 4g
  ['REP000104', 12], // Redmi Note 10Pro
  ['REP000103', 11], // Redmi Note 11 4g
  ['REP000102', 1], // Redmi Note 11 Pro 5g (producto: NOTE 11 PRO)
  ['REP000092', 5], // Redmi Note 12 4g
  ['REP000091', 17], // Redmi Note 12 5g — consolida REP000101
  ['REP000084', 8], // Redmi 12C (producto: XIAOMI 12C)
  ['REP001367', 10], // Redmi Note 14 Pro (producto: REDMI NOTE 14 PRO 4G)
  ['REP000087', 9], // Redmi Note 12 Turbo
  ['REP001368', 2], // "Poco M7 Pro - 1u" + "M7 Pro - 1u" (mismo teléfono)
  ['REP000088', 2], // Redmi Note 14 Pro 5g
  ['REP000094', 3], // Redmi Note 14
  ['REP000095', 2], // Poco X4 Pro 5g
  ['REP000093', 2], // Poco X5 Pro 5g (producto: POCO X5 PRO)
  ['REP000100', 4], // Xiaomi Mi 11
  ['REP000090', 2], // Xiaomi Note 10s (producto: NOTE 10S 4G)
  ['REP000089', 6], // Xiaomi Note 13 Pro 5g
  ['REP000099', 4], // Xiaomi Poco C40
  ['REP000098', 1], // Redmi 13C (producto: XIAOMI 13C)
  ['REP000112', 7], // "Poco C71 - 6u" + "Oppo C71 - 1u" (producto: REDMI A5/C71)
  ['REP000111', 1], // Xiaomi C50
  ['REP000110', 1], // Xiaomi Note 15 Pro 4g
  ['REP000109', 2], // Xiaomi Redmi 15C (producto: XIAOMI 15C)
  ['REP000096', 1], // Redmi 11 Lite

  // ---------- Oppo / Realme ----------
  ['REP000183', 16], // Oppo A60 — consolida REP000196
  ['REP000197', 2], // Oppo A94
  ['REP000195', 3], // "Oppo A78 - 2u" + "Redmi A78 4g - 1u" (no existe Redmi A78)
  ['REP000194', 2], // "Oppo Realme 81" (producto: REALME 8I)
  ['REP000185', 1], // Oppo Reno 10 5g
  ['REP001364', 3], // Oppo Reno 13 5g
  ['REP000186', 2], // Oppo Reno 12F
  ['REP000184', 1], // Oppo Realme C33 4g
  ['REP001365', 1], // "Oppo 59" (producto: OPPO A59)

  // ---------- Honor ----------
  ['REP000179', 3], // Honor X9
  ['REP000182', 3], // Honor X7 — consolida REP000177
  ['REP000173', 2], // Honor X5 (producto: HUAWEI HONOR X5)
  ['REP001359', 2], // Honor X7D
  ['REP000180', 1], // Honor X7B — consolida REP001361
  ['REP000178', 2], // Honor 70

  // ---------- Huawei ----------
  ['REP000171', 7], // Nova 8
  ['REP000174', 2], // Nova 9
  ['REP000172', 1], // Y70 (producto: HUAWEI NOVA Y70)
  ['REP000170', 2], // Y60
  ['REP000169', 1], // P20 Lite
  ['REP000168', 2], // Nova 10 (producto: HUAWEI HW NOVA 10)

  // ---------- Vivo ----------
  ['REP000192', 2], // Vivo Y36 (producto: VIVO Y36 4G)
]

// Duplicados que se consolidan: [código duplicado, código canónico]
// El duplicado queda con cantidad 0 (su cuenta pasó al canónico de RECUENTO).
export const CONSOLIDAR: Array<[string, string]> = [
  ['REP001347', 'REP000149'], // COVER DE SAMSUNG A15
  ['REP001353', 'REP001346'], // COVER DE SAMSUNG A17 (2º)
  ['REP001350', 'REP000153'], // COVER DE SAMSUNG A35/A55 (2º)
  ['REP001351', 'REP000155'], // COVER DE SAMSUNG A37 (2º)
  ['REP001352', 'REP000157'], // COVER DE SAMSUNG A54 (2º)
  ['REP001358', 'REP000073'], // COVER DE MOTOROLA EDGE 50 FUSION (2º)
  ['REP001361', 'REP000180'], // COVER DE HONOR X7B (2º)
  ['REP000177', 'REP000182'], // COVER HUAWEI HONOR X7 (2º)
  ['REP000101', 'REP000091'], // COVER XIAOMI NOTE 12 5G (2º)
  ['REP000196', 'REP000183'], // COVER OPPO A60 (2º)
]

// Covers del recuento que no existían en el inventario: [nombre, cantidad]
export const NUEVOS: Array<[string, number]> = [
  ['COVER SAMSUNG S24 PLUS', 1], // "Samsung Galaxy S24 Plus"
  ['COVER SAMSUNG S26', 1],
  ['COVER SAMSUNG S26 ULTRA', 3],
  ['COVER SAMSUNG Z FLIP', 2],
  ['COVER SAMSUNG Z FOLD 7', 1],
  ['COVER SAMSUNG Z FOLD 5', 1],
  ['COVER IPHONE 12 PRO', 3],
  ['COVER MOTOROLA EDGE 60 FUSION', 1],
  ['COVER MOTOROLA RAZR 40 ULTRA', 1],
  ['COVER XIAOMI POCO F7 PRO', 1],
  ['COVER OPPO A40', 2],
  ['COVER OPPO A54 4G', 1],
  ['COVER HONOR X7A', 2],
  ['COVER HONOR 90', 2],
]

// Líneas del recuento que no se pudieron aplicar (no se identifica el modelo):
const NO_APLICADAS = [
  'Motorola For G - 2u  (no se identificó a qué modelo corresponde)',
  'Motorola EDGE S - 2u  (no existe cover de EDGE S en el inventario)',
]

const datosNuevo = (nombre: string, codigo: string, tallerId: string, cantidad: number) => ({
  tallerId,
  codigoInterno: codigo,
  codigoBarras: codigo,
  categoria: 'COVERS',
  nombre,
  tipo: 'VENTA',
  cantidad,
  costo: 0,
  unidad: 'u',
  stockMinimo: 5,
  precio: PRECIO,
  monedaPrecio: 'USD',
  pagoOperarioTipo: 'FIJO',
  pagoOperarioValor: 0,
  garantiaDias: 0,
  activo: true,
})

async function main() {
  const republica = await db.taller.findUnique({ where: { id: REPUBLICA_ID } })
  const caridad = await db.taller.findUnique({ where: { id: CARIDAD_ID } })
  if (!republica || !caridad) {
    throw new Error('Faltan los talleres. Ejecute antes: bun run db:seed')
  }

  // Catálogos de covers por código, para validar y aplicar.
  const coversRep = await db.producto.findMany({ where: { tallerId: republica.id, categoria: 'COVERS' } })
  const porCodigoRep = new Map(coversRep.map((p) => [p.codigoInterno, p]))
  const coversCar = await db.producto.findMany({ where: { tallerId: caridad.id, categoria: 'COVERS' } })
  const porCodigoCar = new Map(coversCar.map((p) => [p.codigoInterno, p]))

  // Validaciones: códigos existentes, únicos y sin solapes entre tablas.
  const vistos = new Set<string>()
  for (const [codigo] of [...RECUENTO, ...CONSOLIDAR]) {
    if (!porCodigoRep.has(codigo)) {
      throw new Error(`El código ${codigo} de la lista no existe o no es un cover en ${republica.nombre}`)
    }
    if (vistos.has(codigo)) throw new Error(`El código ${codigo} aparece dos veces en la lista`)
    vistos.add(codigo)
  }

  let ajustados = 0
  let iguales = 0
  let precios = 0
  let consolidados = 0

  // 1) Cantidades exactas + precio 7 en República; precio 7 en La Caridad.
  for (const [codigo, contado] of RECUENTO) {
    const p = porCodigoRep.get(codigo)!
    const delta = contado - p.cantidad
    const cambiaPrecio = String(p.precio) !== String(PRECIO) || p.monedaPrecio !== 'USD'
    if (delta !== 0) {
      await db.producto.update({ where: { id: p.id }, data: { cantidad: contado, precio: PRECIO, monedaPrecio: 'USD' } })
      await db.movimientoInventario.create({
        data: { productoId: p.id, tipo: 'AJUSTE', cantidad: delta, nota: `${NOTA} (${p.cantidad} → ${contado})` },
      })
      ajustados++
      console.log(`~ ${codigo}  ${p.nombre}  ${p.cantidad} → ${contado} (${delta > 0 ? '+' : ''}${delta})`)
    } else if (cambiaPrecio) {
      await db.producto.update({ where: { id: p.id }, data: { precio: PRECIO, monedaPrecio: 'USD' } })
    } else {
      iguales++
    }
    if (cambiaPrecio) precios++
    const gemelo = porCodigoCar.get(codigo)
    if (gemelo && (String(gemelo.precio) !== String(PRECIO) || gemelo.monedaPrecio !== 'USD')) {
      await db.producto.update({ where: { id: gemelo.id }, data: { precio: PRECIO, monedaPrecio: 'USD' } })
    }
  }

  // 2) Duplicados → 0 (la cuenta quedó en el canónico).
  for (const [codigo, canonico] of CONSOLIDAR) {
    const p = porCodigoRep.get(codigo)!
    if (p.cantidad !== 0) {
      await db.producto.update({ where: { id: p.id }, data: { cantidad: 0, precio: PRECIO, monedaPrecio: 'USD' } })
      await db.movimientoInventario.create({
        data: { productoId: p.id, tipo: 'AJUSTE', cantidad: -p.cantidad, nota: `${NOTA} (consolidado en ${canonico})` },
      })
      consolidados++
      console.log(`0 ${codigo}  ${p.nombre}  ${p.cantidad} → 0 (consolidado en ${canonico})`)
    }
    const gemelo = porCodigoCar.get(codigo)
    if (gemelo && (String(gemelo.precio) !== String(PRECIO) || gemelo.monedaPrecio !== 'USD')) {
      await db.producto.update({ where: { id: gemelo.id }, data: { precio: PRECIO, monedaPrecio: 'USD' } })
    }
  }

  // 3) Covers nuevos: código correlativo tras el mayor REP del taller.
  // Se comprueba por NOMBRE antes de crear: en una re-ejecución no se
  // duplican (los ya creados aparecen como "ya existe").
  const nombresRep = new Set(coversRep.map((p) => p.nombre))
  const nombresCar = new Set(coversCar.map((p) => p.nombre))
  const codigosRep = await db.producto.findMany({
    where: { tallerId: republica.id, codigoInterno: { startsWith: 'REP' } },
    select: { codigoInterno: true },
  })
  let max = 0
  for (const c of codigosRep) max = Math.max(max, parseInt(c.codigoInterno.replace(/\D+/g, ''), 10) || 0)

  let creados = 0
  for (const [nombre, contado] of NUEVOS) {
    if (nombresRep.has(nombre)) {
      console.log(`= ${nombre}  ya existe en el inventario, no se crea`)
      continue
    }
    max += 1
    const codigo = `REP${String(max).padStart(6, '0')}`
    const producto = await db.producto.create({ data: datosNuevo(nombre, codigo, republica.id, contado) })
    if (contado > 0) {
      await db.movimientoInventario.create({
        data: { productoId: producto.id, tipo: 'ENTRADA', cantidad: contado, costoUnitario: 0, nota: `Carga inicial — ${NOTA}` },
      })
    }
    creados++
    console.log(`+ ${codigo}  ${nombre}  (${contado})`)
    // Gemelo en La Caridad con cantidad 0 (mismo código, mismo catálogo).
    if (!nombresCar.has(nombre)) {
      await db.producto.create({ data: datosNuevo(nombre, codigo, caridad.id, 0) })
    }
  }

  // 4) Covers que NO estaban en la lista: no se tocan, se listan para revisar.
  const referenciados = new Set([...RECUENTO.map(([c]) => c), ...CONSOLIDAR.map(([c]) => c)])
  const sinListar = coversRep.filter((p) => !referenciados.has(p.codigoInterno))

  console.log(`\nResumen del recuento de covers en ${republica.nombre}:`)
  console.log(`  ${ajustados} ajustados · ${iguales} ya coincidían · ${precios} precios puestos a ${PRECIO} USD`)
  console.log(`  ${consolidados} duplicados consolidados a 0 · ${creados} covers nuevos creados`)
  console.log(`  Precio ${PRECIO} USD aplicado también en ${caridad.nombre} (stock no tocado)`)
  if (sinListar.length) {
    console.log(`\nCovers del inventario que NO estaban en la lista (quedan como están):`)
    sinListar.forEach((p) => console.log(`  ${p.codigoInterno}  stock=${p.cantidad}  ${p.nombre}`))
  }
  if (NO_APLICADAS.length) {
    console.log(`\nLíneas del recuento NO aplicadas (revisar con el encargado):`)
    NO_APLICADAS.forEach((l) => console.log(`  · ${l}`))
  }
}

// Solo se ejecuta al invocarlo directamente (bun prisma/actualizar-covers.ts),
// no cuando otro script importa RECUENTO/CONSOLIDAR/NUEVOS.
if (import.meta.main) {
  main()
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
    .finally(() => db.$disconnect())
}
