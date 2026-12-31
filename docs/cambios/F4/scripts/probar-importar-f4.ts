// Pruebas unitarias del núcleo de F4 (sin servidor ni proveedor IA):
// parseo xlsx/CSV/TXT, normalización de números sucios y monedas, similitud
// de trigramas, extracción mecánica, validación y emparejamiento en cascada.
// Ejecutar: bun scripts/probar-importar-f4.ts
import ExcelJS from 'exceljs'
import { parsearArchivo, parsearPegado, ErrorParseo, MAX_FILAS } from '../src/lib/ia/importar/parse'
import {
  parsearNumero,
  monedaDeTexto,
  similitud,
  claveNormalizada,
  unidadDeTexto,
} from '../src/lib/ia/importar/normalizar'
import {
  aplicarEstructura,
  extraerMecanico,
  validarFila,
  emparejarFila,
  nuevoEmparejamiento,
  estimarLote,
  estructuraHeuristica,
  type EstructuraHoja,
  type FilaTrabajo,
  type ProductoCatalogo,
  type EstadoEmparejamiento,
} from '../src/lib/ia/importar/pipeline'

let pasan = 0
let fallan = 0
function ok(nombre: string, cond: boolean, detalle = ''): void {
  if (cond) {
    pasan++
    console.log(`  ✓ ${nombre}`)
  } else {
    fallan++
    console.log(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ''}`)
  }
}
function igual<T>(nombre: string, esperado: T, obtenido: T): void {
  ok(nombre, JSON.stringify(esperado) === JSON.stringify(obtenido), `esperaba ${JSON.stringify(esperado)}, obtuvo ${JSON.stringify(obtenido)}`)
}

// ============================================================
console.log('— normalizar: números sucios')
// ============================================================
igual('"$5.50" → 5.5', 5.5, parsearNumero('$5.50'))
igual('"5,50" → 5.5', 5.5, parsearNumero('5,50'))
igual('"1.234,56" → 1234.56', 1234.56, parsearNumero('1.234,56'))
igual('"1,234.56" → 1234.56', 1234.56, parsearNumero('1,234.56'))
igual('"5.000" → 5000 (miles)', 5000, parsearNumero('5.000'))
igual('"5 usd" → 5', 5, parsearNumero('5 usd'))
igual('"10u" → 10', 10, parsearNumero('10u'))
igual('"5 unidades" → 5', 5, parsearNumero('5 unidades'))
igual('"abc" → null', null, parsearNumero('abc'))
igual('"" → null', null, parsearNumero(''))
igual('"-3" → -3', -3, parsearNumero('-3'))
igual('"2.900 CUP" → 2900', 2900, parsearNumero('2.900 CUP'))

console.log('— normalizar: monedas y unidades insinuadas')
igual('"$5.50" → USD', 'USD', monedaDeTexto('$5.50'))
igual('"5 cuc" → USD', 'USD', monedaDeTexto('5 cuc'))
igual('"2300 cup" → CUP', 'CUP', monedaDeTexto('2300 cup'))
igual('"10 €" → EUR', 'EUR', monedaDeTexto('10 €'))
igual('"mica" → null', null, monedaDeTexto('mica'))
igual('"3 metros" → m', 'm', unidadDeTexto('3 metros'))
igual('"2 rollos" → rollo', 'rollo', unidadDeTexto('2 rollos'))
igual('"5 unidades" → u', 'u', unidadDeTexto('5 unidades'))

console.log('— normalizar: similitud de trigramas')
ok('iguales → 1', similitud('Mica iPhone 13', 'mica iphone 13') === 1)
ok('clave igual ignora puntuación ≈ 0.97', similitud('mica-iphone-13', 'MICA IPHONE 13') >= 0.97)
ok('contención ≥ 0.78', similitud('mica iphone 13', 'mica iphone 13 pro max') >= 0.78)
ok('distintos < 0.5', similitud('bateria samsung a12', 'tornillo iphone') < 0.5)
ok('clave vacía no rompe', claveNormalizada('   ') === '')

// ============================================================
console.log('— parse: CSV / TXT / pegado')
// ============================================================
const pegado = parsearPegado('Producto,Precio,Cantidad\nMica iPhone 13,"$5.50",10\nCable USB-C,120,5\n')
igual('pegado: 2 hojas→1, 3 filas', 3, pegado.hojas[0].filas.length)
igual('pegado: celda con comillas', '$5.50', pegado.hojas[0].filas[1][1])
const pegadoTab = parsearPegado('Nombre\tPrecio\nMica\t100\n')
igual('pegado con TAB: autodetección', 2, pegadoTab.hojas[0].filas.length)
try {
  parsearPegado('')
  ok('texto vacío → ErrorParseo', false)
} catch (e) {
  ok('texto vacío → ErrorParseo', e instanceof ErrorParseo)
}

// límite de filas: generar un CSV con MAX_FILAS+1 filas
const gigante = 'a\n'.repeat(MAX_FILAS + 5)
try {
  parsearPegado(gigante)
  ok('tope de 10.000 filas → ErrorParseo', false)
} catch (e) {
  ok('tope de 10.000 filas → ErrorParseo', e instanceof ErrorParseo)
}

// ============================================================
console.log('— parse: xlsx real generado con ExcelJS')
// ============================================================
const wb = new ExcelJS.Workbook()
const ws = wb.addWorksheet('Inventario')
ws.addRow(['Producto', 'Código', 'Precio'])
ws.addRow(['Mica iPhone 13', 'MICA-13', 5.5])
ws.addRow(['Cable USB-C', 'CABLE-USBC', 120])
const ws2 = wb.addWorksheet('Notas')
ws2.addRow(['esto no es inventario'])
const buf = await wb.xlsx.writeBuffer()
const xlsx = await parsearArchivo('inventario.xlsx', Buffer.from(buf))
igual('xlsx: 2 hojas visibles', 2, xlsx.hojas.length)
igual('xlsx: hoja 1 con 3 filas', 3, xlsx.hojas[0].filas.length)
igual('xlsx: celda numérica a texto', '5.5', xlsx.hojas[0].filas[1][2])
try {
  await parsearArchivo('datos.xls', Buffer.from('x'))
  ok('.xls antiguo → ErrorParseo', false)
} catch (e) {
  ok('.xls antiguo → ErrorParseo', e instanceof ErrorParseo)
}
try {
  await parsearArchivo('datos.pdf', Buffer.from('x'))
  ok('extensión rara → ErrorParseo', false)
} catch (e) {
  ok('extensión rara → ErrorParseo', e instanceof ErrorParseo)
}

// ============================================================
console.log('— estructura heurística + aplicarEstructura')
// ============================================================
const hojaCsv = parsearPegado('Producto,Código,Cantidad,Precio,Moneda\nMica iPhone 13,M-13,10,2300,CUP\nCable,C-1,5,120,CUP\n').hojas[0]
const heur = estructuraHeuristica(hojaCsv)
igual('heurística: encabezado en fila 0', 0, heur.filaEncabezados)
const mapa = Object.fromEntries(heur.columnas.map((c) => [c.letra, c.campo]))
igual('heurística: A=nombre', 'nombre', mapa.A)
igual('heurística: B=codigoInterno', 'codigoInterno', mapa.B)
igual('heurística: C=cantidad', 'cantidad', mapa.C)
igual('heurística: D=precio', 'precio', mapa.D)

const estructura: EstructuraHoja = {
  filaEncabezados: 0,
  columnas: [
    { letra: 'A', titulo: 'Producto', campo: 'nombre' },
    { letra: 'B', titulo: 'Código', campo: 'codigoInterno' },
    { letra: 'C', titulo: 'Cant.', campo: 'cantidad' },
    { letra: 'D', titulo: 'Precio', campo: 'precio' },
    { letra: 'E', titulo: 'Mon.', campo: 'ignorar' },
  ],
  filasIgnorar: [],
}
const filasCrudas = aplicarEstructura(hojaCsv, estructura)
igual('aplicar: 2 filas de datos (sin encabezado)', 2, filasCrudas.length)
igual('aplicar: numero = fila real del archivo (2)', 2, filasCrudas[0].numero)

console.log('— extracción mecánica (sin IA)')
const m1 = extraerMecanico({ nombre: 'Mica iPhone 13', cantidad: '10u', precio: '$5.50', moneda: null as unknown as string })
igual('mecánico: nombre', 'Mica iPhone 13', m1.nombre)
igual('mecánico: cantidad "10u" → 10', 10, m1.cantidad)
igual('mecánico: precio "$5.50" → 5.5', 5.5, m1.precio)
igual('mecánico: moneda insinuada en el precio → USD', 'USD', m1.moneda)
igual('mecánico: presentes', ['nombre', 'cantidad', 'precio', 'moneda'], m1.presentes)
const m2 = extraerMecanico({ tipo: 'Servicio de reparación' })
igual('mecánico: tipo servicio → SERVICIO_ELECTRONICA', 'SERVICIO_ELECTRONICA', m2.tipo)

console.log('— validación Zod post-IA')
ok('fila válida pasa', validarFila(extraerMecanico({ nombre: 'Mica', precio: '2300' })) === null)
ok('sin nombre → error', validarFila(extraerMecanico({ precio: '2300' })) !== null)
ok('nombre de 1 letra → error', validarFila(extraerMecanico({ nombre: 'M' })) !== null)
ok('precio negativo → error', validarFila(extraerMecanico({ nombre: 'Mica', precio: '-5' })) !== null)
const conAviso = extraerMecanico({ nombre: 'Mica', precio: '0' })
validarFila(conAviso)
ok('precio 0 → aviso «sin precio»', conAviso.avisos.some((a) => a.startsWith('sin precio')))

// ============================================================
console.log('— emparejamiento en cascada (etapa 5)')
// ============================================================
const productos: ProductoCatalogo[] = [
  { id: 'p1', codigoInterno: 'M-13', codigoBarras: '750123', nombre: 'Mica de pantalla iPhone 13', categoria: 'Micas de pantalla', tipo: 'VENTA', unidad: 'u', precio: 2300, monedaPrecio: 'CUP', costo: 1200, pagoOperarioTipo: 'FIJO', pagoOperarioValor: 200, garantiaDias: 30, activo: true },
  { id: 'p2', codigoInterno: 'BAT-11', codigoBarras: '750124', nombre: 'Batería iPhone 11', categoria: 'Baterías', tipo: 'VENTA', unidad: 'u', precio: 1800, monedaPrecio: 'CUP', costo: 900, pagoOperarioTipo: 'FIJO', pagoOperarioValor: 150, garantiaDias: 60, activo: true },
]
const estado: EstadoEmparejamiento = nuevoEmparejamiento(productos)

function filaTrabajo(numero: number, crudo: Record<string, string | null>): FilaTrabajo {
  return { numero, crudo, datos: extraerMecanico(crudo), estado: 'NUEVO', productoId: null, confianza: null, error: null, camposIa: null, incluida: true }
}
// Stub del índice de productos que respeta el contrato de emparejarFila
// (el índice real se ejercita en la integración con la BD; aquí lo que
// importa son las reglas de la cascada).
class IndiceStub {
  mejorMatch(nombre: string): { p: ProductoCatalogo; s: number } | null {
    let mejor: { p: ProductoCatalogo; s: number } | null = null
    for (const p of productos) {
      const s = similitud(nombre, p.nombre)
      if (s >= 0.72 && s > (mejor?.s ?? 0)) mejor = { p, s }
    }
    return mejor
  }
}
const indice = new IndiceStub() as unknown as Parameters<typeof emparejarFila>[2]

const f1 = filaTrabajo(2, { nombre: 'Mica de pantalla iPhone 13 Pro Max', codigoInterno: 'm-13', cantidad: '5' })
emparejarFila(f1, estado, indice)
ok('código exacto (mayús/minús) → ACTUALIZA', f1.estado === 'ACTUALIZA' && f1.productoId === 'p1')
ok('ACTUALIZA queda incluida', f1.incluida)

const f2 = filaTrabajo(3, { nombre: 'Mica de pantalla iPhone 13', codigoBarras: '750123' })
emparejarFila(f2, estado, indice)
ok('código de barras exacto → ACTUALIZA', f2.estado === 'ACTUALIZA' && f2.productoId === 'p1')

const f3 = filaTrabajo(4, { nombre: 'Mica de pantalla iPhone 13 regular' })
emparejarFila(f3, estado, indice)
ok('nombre similar sin código → DUPLICADO (no incluida)', f3.estado === 'DUPLICADO' && !f3.incluida && f3.productoId === 'p1')
ok('DUPLICADO con confianza redondeada', f3.confianza !== null && f3.confianza > 0.7 && f3.confianza <= 1)

const f4 = filaTrabajo(5, { nombre: 'Tornillería completa iPhone 11' })
emparejarFila(f4, estado, indice)
ok('sin match → NUEVO', f4.estado === 'NUEVO' && f4.incluida)

const f5 = filaTrabajo(6, { nombre: 'Mica de pantalla iPhone 13 otra vez', codigoInterno: 'm-13' })
emparejarFila(f5, estado, indice)
ok('repetido intra-archivo → DUPLICADO con nota de fila', f5.estado === 'DUPLICADO' && (f5.error ?? '').includes('fila 2'))

const f6 = filaTrabajo(7, { nombre: 'Producto roto', precio: '-5' })
const errF6 = validarFila(f6.datos!)
if (errF6) {
  f6.estado = 'ERROR'
  f6.error = errF6
  f6.incluida = false
}
emparejarFila(f6, estado, indice)
ok('ERROR prevalidado sigue ERROR y no incluida', f6.estado === 'ERROR' && !f6.incluida)

console.log('— estimación (§8.3)')
igual('100 filas → 2 chunks', 2, estimarLote(100).chunks)
igual('51 filas → 2 chunks', 2, estimarLote(51).chunks)
igual('10.000 filas → 200 chunks', 200, estimarLote(10_000).chunks)

console.log('================================')
console.log(`Resultado: ${pasan} pasan, ${fallan} fallan`)
if (fallan > 0) process.exit(1)
