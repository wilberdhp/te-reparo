import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RECuento } from '../prisma/seed-micas'

// Genera prisma/productos-caridad.json a partir de prisma/productos-republica.json:
// el mismo catálogo adaptado al taller La Caridad.
//
//  · Mismos productos, mismo código de barras pero SIN GUION:
//    REP-000001 → REP000001 (interno y de barras, que van sincronizados).
//  · cantidad: 0 en todos (el stock físico es de cada taller; en La Caridad
//    se ajusta luego con entradas o el recuento físico).
//  · Se añaden también las micas nuevas del recuento (seed-micas.ts, RECuento):
//    en República se crearon con códigos correlativos a partir del mayor del
//    JSON, así que aquí se generan igual (continuando la serie, sin guion)
//    para que el catálogo quede idéntico al del taller República.
//    Las líneas del recuento que ya existen en el JSON no se duplican.
//  · El resto de los campos se copian tal cual (precios, costos, pagos...).
//    El pago al operario se normaliza después con db:actualizar-pago-operario.
//
// Ejecutar con: bun scripts/generar-json-caridad.ts
// (no toca la base de datos; solo escribe el JSON)

const AQUI = dirname(fileURLToPath(import.meta.url))
const ORIGEN = join(AQUI, '..', 'prisma', 'productos-republica.json')
const DESTINO = join(AQUI, '..', 'prisma', 'productos-caridad.json')
const TALLER_CARIDAD = 'Te Reparo - La Caridad'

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

const { taller: tallerJson, productos } = JSON.parse(readFileSync(ORIGEN, 'utf-8')) as {
  taller: string
  productos: ProductoSeed[]
}
if (tallerJson !== 'Te Reparo - República') {
  throw new Error(`El JSON origen pertenece a "${tallerJson}", se esperaba "Te Reparo - República"`)
}

const sinGuion = (c: string) => c.replaceAll('-', '')

// 1) Adaptar los productos del JSON: código sin guion y cantidad 0.
const adaptados: ProductoSeed[] = productos.map((p) => ({
  ...p,
  codigoInterno: sinGuion(p.codigoInterno),
  codigoBarras: sinGuion(p.codigoBarras),
  cantidad: 0,
}))

// 2) Micas del recuento que NO están en el JSON: en República las creó
//    seed-micas.ts con códigos correlativos al mayor del JSON (REP001376...).
//    Se generan aquí igual, en el mismo orden, para replicar el catálogo.
let max = 0
for (const p of adaptados) {
  const n = parseInt(p.codigoInterno.replace(/\D+/g, ''), 10) || 0
  if (n > max) max = n
}
const existentes = new Set(adaptados.map((p) => `${p.categoria}||${p.nombre}`))
let micas = 0
for (const [categoria, nombre] of RECuento) {
  if (existentes.has(`${categoria}||${nombre}`)) continue
  max += 1
  const codigo = `REP${String(max).padStart(6, '0')}`
  adaptados.push({
    codigoInterno: codigo,
    codigoBarras: codigo,
    categoria,
    nombre,
    tipo: 'VENTA',
    cantidad: 0,
    costo: 0,
    unidad: 'u',
    stockMinimo: 5,
    precio: 0,
    monedaPrecio: 'USD',
    pagoOperarioTipo: 'FIJO',
    pagoOperarioValor: 0,
    garantiaDias: 0,
  })
  micas++
}

// 3) Comprobaciones antes de escribir.
const codigos = adaptados.map((p) => p.codigoInterno)
const duplicados = codigos.length - new Set(codigos).size
const conGuion = adaptados.filter((p) => p.codigoInterno.includes('-') || p.codigoBarras.includes('-')).length
const conStock = adaptados.filter((p) => p.cantidad !== 0).length
if (duplicados || conGuion || conStock) {
  throw new Error(`Inconsistencias: ${duplicados} códigos duplicados, ${conGuion} con guion, ${conStock} con stock`)
}

writeFileSync(DESTINO, JSON.stringify({ taller: TALLER_CARIDAD, productos: adaptados }, null, 2) + '\n', 'utf-8')

console.log(`Origen (${tallerJson}): ${productos.length} productos`)
console.log(`Micas del recuento añadidas: ${micas} (códigos REP${String(max - micas + 1).padStart(6, '0')} … REP${String(max).padStart(6, '0')})`)
console.log(`Escrito ${DESTINO}: ${adaptados.length} productos para "${TALLER_CARIDAD}"`)
console.log(`Sin guion: ${adaptados.length - conGuion}/${adaptados.length} · cantidad 0: ${adaptados.length - conStock}/${adaptados.length}`)
