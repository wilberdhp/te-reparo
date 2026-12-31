// Siembra un lote BORRADOR de importación SIN proveedor IA (F4): ejecuta el
// pipeline con extracción mecánica (la IA es opcional en cada etapa) sobre un
// CSV de prueba contra el catálogo real del taller República. Deja el lote
// listo para que scripts/verificar-f4.sh pruebe previsualización, edición y
// confirmación por HTTP.
//
// Filas sembradas (deterministas):
//   2 · ACTUALIZA  por código interno exacto de un producto real (cant. 5)
//   3 · DUPLICADO  difuso (mismo nombre que el existente, otro código)
//   4 · NUEVO      «Cable USB-C trenzado 1m» (cant. 20, sin código → auto)
//   5 · ERROR      fila sin nombre
//   6 · NUEVO      precio anómalo dentro de una categoría real del catálogo
//   7 · DUPLICADO  intra-archivo (repite el código de la fila 2)
//
// Ejecutar: DATABASE_URL=… bun scripts/sembrar-lote-f4.ts
// Imprime el id del lote (y lo limpia antes si había uno de una corrida previa).
import { db } from '../src/lib/db'
import { parsearPegado } from '../src/lib/ia/importar/parse'
import {
  aplicarEstructura,
  cargarCatalogo,
  extraerMecanico,
  validarFila,
  emparejarFila,
  nuevoEmparejamiento,
  estadisticasCategoria,
  avisarPrecioAnomalo,
  resumenFilas,
  type EstructuraHoja,
  type FilaTrabajo,
} from '../src/lib/ia/importar/pipeline'
import { tasasVigentes } from '../src/lib/ajustes'

// Limpieza idempotente de corridas anteriores.
await db.importacionLote.deleteMany({ where: { estructuraJson: { contains: '"sembrado-f4"' } } })

const taller = await db.taller.findFirst({ where: { nombre: { contains: 'República' } } })
if (!taller) throw new Error('No existe el taller República (¿falta bun run db:seed?)')
const usuario = await db.usuario.findFirst({ where: { username: 'Ranset' } })
if (!usuario) throw new Error('No existe el usuario Ranset')

// Un producto real del catálogo para el ACTUALIZA por código y el difuso.
const referencia = await db.producto.findFirst({
  where: { tallerId: taller.id, tipo: 'VENTA', categoria: { not: '' } },
  orderBy: { nombre: 'asc' },
})
if (!referencia) throw new Error('El taller no tiene productos (¿falta bun run db:seed?)')

// Una categoría de PRUEBA con 3 productos con precio real: da la mediana
// para el aviso de precio anómalo de la fila 6 (el inventario sembrado no
// trae precios). Se limpian al final de scripts/verificar-f4.sh.
await db.producto.deleteMany({ where: { categoria: 'PRUEBA-F4' } })
await db.producto.createMany({
  data: [1, 2, 3].map((i) => ({
    tallerId: taller.id,
    codigoInterno: `F4-AUX-${String(i).padStart(3, '0')}`,
    codigoBarras: `F4-AUX-${String(i).padStart(3, '0')}`,
    categoria: 'PRUEBA-F4',
    nombre: `Accesorio auxiliar prueba F4 ${i}`,
    tipo: 'VENTA',
    cantidad: 0,
    costo: 50,
    unidad: 'u',
    precio: 100,
    monedaPrecio: 'CUP',
  })),
})

const CSV = [
  'Producto,Código,Cantidad,Precio,Moneda,Categoría',
  `"${referencia.nombre}",${referencia.codigoInterno},5,${referencia.precio.toString()},${referencia.monedaPrecio},${referencia.categoria}`,
  `"${referencia.nombre} (unidad extra)",CODIGO-SUELTO,3,${referencia.precio.toString()},${referencia.monedaPrecio},${referencia.categoria}`,
  'Cable USB-C trenzado 1m,,20,120,CUP,Accesorios',
  ',SIN-NOMBRE,5,100,CUP,Accesorios',
  'Tornillería especial prueba,,10,999999,CUP,PRUEBA-F4',
  `"${referencia.nombre} repetido",${referencia.codigoInterno},5,${referencia.precio.toString()},${referencia.monedaPrecio},${referencia.categoria}`,
].join('\n')

const estructura: EstructuraHoja & { notas?: string } = {
  filaEncabezados: 0,
  columnas: [
    { letra: 'A', titulo: 'Producto', campo: 'nombre' },
    { letra: 'B', titulo: 'Código', campo: 'codigoInterno' },
    { letra: 'C', titulo: 'Cantidad', campo: 'cantidad' },
    { letra: 'D', titulo: 'Precio', campo: 'precio' },
    { letra: 'E', titulo: 'Moneda', campo: 'moneda' },
    { letra: 'F', titulo: 'Categoría', campo: 'categoria' },
  ],
  filasIgnorar: [],
  notas: 'sembrado-f4',
}

const parseado = parsearPegado(CSV)
const hoja = parseado.hojas[0]
const filasCrudas = aplicarEstructura(hoja, estructura)

const [catalogo, tasas] = await Promise.all([cargarCatalogo(taller.id), tasasVigentes()])
const stats = estadisticasCategoria(catalogo.indice, tasas)
const emparejamiento = nuevoEmparejamiento(catalogo.indice.todos)

const filas: FilaTrabajo[] = filasCrudas.map((f) => {
  const datos = extraerMecanico(f.crudo)
  const fila: FilaTrabajo = { numero: f.numero, crudo: f.crudo, datos, estado: 'NUEVO', productoId: null, confianza: null, error: null, camposIa: null, incluida: true }
  const error = validarFila(datos)
  if (error) {
    fila.estado = 'ERROR'
    fila.error = error
    fila.incluida = false
  }
  emparejarFila(fila, emparejamiento, catalogo.indice)
  if (fila.estado !== 'ERROR') avisarPrecioAnomalo(fila, stats, tasas, catalogo.indice)
  return fila
})

const resumen = resumenFilas(filas)
const lote = await db.importacionLote.create({
  data: {
    tallerId: taller.id,
    usuarioId: usuario.id,
    origen: 'PEGADO',
    estado: 'BORRADOR',
    estructuraJson: JSON.stringify({ hoja: hoja.nombre, ...estructura, sembradoF4: true }),
    totalFilas: filas.length,
    chunksTotal: 1,
    chunksHechos: 1,
    resumenJson: JSON.stringify(resumen),
  },
})
await db.importacionFila.createMany({
  data: filas.map((f) => ({
    loteId: lote.id,
    numero: f.numero,
    estado: f.estado,
    productoId: f.productoId,
    confianza: f.confianza === null ? null : f.confianza,
    datosJson: JSON.stringify({ ...f.datos, presentes: f.datos!.presentes, avisos: f.datos!.avisos }),
    origenJson: JSON.stringify(f.crudo),
    error: f.error,
    incluida: f.incluida,
  })),
})

console.log('LOTE=' + lote.id)
console.log(`Producto de referencia: ${referencia.nombre} (${referencia.codigoInterno}, id ${referencia.id}, stock ${referencia.cantidad})`)
console.log(`Categoría para el aviso de precio: PRUEBA-F4 (3 auxiliares a 100 CUP)`)
console.log(
  'Filas:',
  filas.map((f) => `#${f.numero}=${f.estado}${f.error ? `(${f.error.slice(0, 40)})` : ''}`).join(' ')
)
console.log(`Resumen: ${JSON.stringify(resumen)}`)
await db.$disconnect()
