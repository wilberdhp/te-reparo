// Siembra productos con cada patología de la auditoría (F5) en el taller
// República, SIN proveedor IA: el análisis usa el camino mecánico. Deja los
// datos listos para scripts/verificar-f5.sh y se limpia al final de este.
//
// Productos sembrados (deterministas, códigos F5-###):
//   F5-001  STOCK_NEGATIVO     cantidad -3 con movimientos que cuadran (-3)
//   F5-002  DERIVA_STOCK       cantidad 10, movimientos suman 7 → cuadre +3
//   F5-003  VENTA_PERDIDA      precio 5 < costo 8
//   F5-004  COSTO_CERO         costo 0, precio 100 (mediana 50 de su categoría)
//   F5-005  PRECIO_CERO        precio 0, costo 10
//   F5-006  STOCK_MINIMO       cantidad 2 < mínimo 5
//   F5-007  BARRAS_VACIO       sin código de barras → sugerido el interno
//   F5-008  MONEDA_INVALIDA    moneda CUC → sugerida CUP
//   F5-009  NEGATIVO_IMPOSIBLE garantía -30 y pago operario -5 → cero
//   F5-010  SERVICIO_STOCK     servicio con 4 en stock → ajuste -4
//   F5-011..013  auxiliares con costo 40/50/60 (dan la mediana a F5-004)
//   F5-101/102/103  CATEGORIA_VARIANTE  «PRUEBA-F5 Micas»×2 + «prueba-f5 micas»
//   F5-201/202  DUPLICADO  «Pantalla iPhone 13 Pro» y «pantalla iphone 13 pro»
//   F5-300  control sano (cero hallazgos)
//
// Ejecutar: DATABASE_URL=… bun scripts/sembrar-auditoria-f5.ts
import { db } from '../src/lib/db'
import { D } from '../src/lib/money'

await db.movimientoInventario.deleteMany({ where: { nota: { contains: 'F5-' } } })
await db.producto.deleteMany({ where: { codigoInterno: { startsWith: 'F5-' } } })

const taller = await db.taller.findFirst({ where: { nombre: { contains: 'República' } } })
if (!taller) throw new Error('No existe el taller República (¿falta bun run db:seed?)')
const usuario = await db.usuario.findFirst({ where: { username: 'Ranset' } })
if (!usuario) throw new Error('No existe el usuario Ranset')

interface Siembra {
  ci: string
  nombre: string
  categoria: string
  tipo?: string
  cantidad?: number
  costo?: number
  precio?: number
  moneda?: string
  barras?: string
  stockMinimo?: number
  garantiaDias?: number
  pagoValor?: number
  movimientos?: Array<{ tipo: string; cantidad: number }>
}

const siembras: Siembra[] = [
  { ci: 'F5-001', nombre: 'Producto stock negativo F5', categoria: 'PRUEBA-F5', cantidad: -3, movimientos: [{ tipo: 'ENTRADA', cantidad: 2 }, { tipo: 'VENTA', cantidad: 5 }] },
  { ci: 'F5-002', nombre: 'Producto con deriva F5', categoria: 'PRUEBA-F5', cantidad: 10, movimientos: [{ tipo: 'ENTRADA', cantidad: 7 }] },
  { ci: 'F5-003', nombre: 'Producto venta a pérdida F5', categoria: 'PRUEBA-F5', cantidad: 1, costo: 8, precio: 5, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-004', nombre: 'Producto costo cero F5', categoria: 'PRUEBA-F5 COSTOS', cantidad: 2, costo: 0, precio: 100, movimientos: [{ tipo: 'ENTRADA', cantidad: 2 }] },
  { ci: 'F5-005', nombre: 'Producto precio cero F5', categoria: 'PRUEBA-F5', cantidad: 1, costo: 10, precio: 0, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-006', nombre: 'Producto bajo mínimo F5', categoria: 'PRUEBA-F5', cantidad: 2, stockMinimo: 5, movimientos: [{ tipo: 'ENTRADA', cantidad: 2 }] },
  { ci: 'F5-007', nombre: 'Producto sin barras F5', categoria: 'PRUEBA-F5', cantidad: 3, barras: '', movimientos: [{ tipo: 'ENTRADA', cantidad: 3 }] },
  { ci: 'F5-008', nombre: 'Producto moneda inválida F5', categoria: 'PRUEBA-F5', cantidad: 1, moneda: 'CUC', movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-009', nombre: 'Producto negativos F5', categoria: 'PRUEBA-F5', cantidad: 1, garantiaDias: -30, pagoValor: -5, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-010', nombre: 'Servicio con stock F5', categoria: 'PRUEBA-F5', tipo: 'SERVICIO_ELECTRONICA', cantidad: 4, precio: 200 },
  { ci: 'F5-011', nombre: 'Auxiliar costo F5 1', categoria: 'PRUEBA-F5 COSTOS', cantidad: 1, costo: 40, precio: 200, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-012', nombre: 'Auxiliar costo F5 2', categoria: 'PRUEBA-F5 COSTOS', cantidad: 1, costo: 50, precio: 200, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-013', nombre: 'Auxiliar costo F5 3', categoria: 'PRUEBA-F5 COSTOS', cantidad: 1, costo: 60, precio: 200, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-101', nombre: 'Mica auxiliar F5 uno', categoria: 'PRUEBA-F5 Micas', cantidad: 1, costo: 10, precio: 30, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-102', nombre: 'Mica auxiliar F5 dos', categoria: 'PRUEBA-F5 Micas', cantidad: 1, costo: 10, precio: 30, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-103', nombre: 'Mica auxiliar F5 tres', categoria: 'prueba-f5 micas', cantidad: 1, costo: 10, precio: 30, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-201', nombre: 'Pantalla iPhone 13 Pro', categoria: 'PRUEBA-F5', cantidad: 1, costo: 90, precio: 120, movimientos: [{ tipo: 'ENTRADA', cantidad: 1 }] },
  { ci: 'F5-202', nombre: 'pantalla iphone 13 pro', categoria: 'PRUEBA-F5', cantidad: 2, costo: 90, precio: 120, movimientos: [{ tipo: 'ENTRADA', cantidad: 2 }] },
  { ci: 'F5-300', nombre: 'Control sano F5', categoria: 'PRUEBA-F5', cantidad: 4, costo: 20, precio: 50, movimientos: [{ tipo: 'ENTRADA', cantidad: 4 }] },
]

for (const s of siembras) {
  const p = await db.producto.create({
    data: {
      tallerId: taller.id,
      codigoInterno: s.ci,
      codigoBarras: s.barras === undefined ? s.ci : s.barras,
      categoria: s.categoria,
      nombre: s.nombre,
      tipo: s.tipo ?? 'VENTA',
      cantidad: s.cantidad ?? 0,
      costo: D(s.costo ?? 0),
      unidad: 'u',
      stockMinimo: s.stockMinimo ?? 0,
      precio: D(s.precio ?? 0),
      monedaPrecio: s.moneda ?? 'CUP',
      pagoOperarioTipo: 'FIJO',
      pagoOperarioValor: D(s.pagoValor ?? 0),
      garantiaDias: s.garantiaDias ?? 30,
      activo: true,
    },
  })
  for (const m of s.movimientos ?? []) {
    await db.movimientoInventario.create({
      data: {
        productoId: p.id,
        tipo: m.tipo,
        cantidad: m.cantidad,
        costoUnitario: D(s.costo ?? 0),
        usuarioId: usuario.id,
        nota: `Siembra F5 ${s.ci}`,
      },
    })
  }
}

const ids = await db.producto.findMany({ where: { codigoInterno: { startsWith: 'F5-' } }, select: { id: true, codigoInterno: true } })
const por = Object.fromEntries(ids.map((p) => [p.codigoInterno, p.id]))
console.log(`SEMBrados=${ids.length}`)
console.log(`ID_DERIVA=${por['F5-002']}`)
console.log(`ID_SERVICIO=${por['F5-010']}`)
console.log(`ID_MONEDA=${por['F5-008']}`)
console.log(`ID_BARRAS=${por['F5-007']}`)
console.log(`ID_COSTO=${por['F5-004']}`)
console.log(`ID_MICA1=${por['F5-101']}`)
console.log(`ID_MICA3=${por['F5-103']}`)
await db.$disconnect()
