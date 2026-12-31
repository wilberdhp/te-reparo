// Parseo determinista de archivos de importación (F4, plan §8, etapa 1).
// El binario NUNCA va al modelo: ExcelJS/PapaParse convierten el archivo en
// una grilla cruda (celdas tal cual, como texto) y la IA trabaja sobre texto.
//
//  · .xlsx  → ExcelJS (hoja por hoja, hasta 5 hojas, celdas como string)
//  · .csv/.txt → PapaParse con autodetección de separador (, ; | TAB)
//  · texto pegado / lista del chat → PapaParse sobre líneas
//
// Topes del plan §8.1: 10 MB por archivo y 10.000 filas por lote (más =
// error claro pidiendo partir en lotes). Las celdas se truncan a 200
// caracteres (defensivo: nada de megabytes en una celda maliciosa).

import ExcelJS from 'exceljs'
import Papa from 'papaparse'

/** Tope de tamaño y filas (plan §8.1/§10). */
export const MAX_BYTES = 10 * 1024 * 1024
export const MAX_FILAS = 10_000
/** Máximo de hojas que se analizan de un Excel (las demás se ignoran con aviso). */
export const MAX_HOJAS = 5
/** Largo máximo de una celda al construir la grilla. */
const MAX_CELDA = 200

/** Un archivo ya parseado: hojas con grilla cruda (strings). */
export interface ArchivoParseado {
  origen: 'EXCEL' | 'CSV' | 'TXT' | 'PEGADO' | 'CHAT'
  hojas: Hoja[]
  avisos: string[] // p. ej. "se ignoraron 2 hojas adicionales"
}

export interface Hoja {
  nombre: string
  /** Grilla cruda: cada fila un array de celdas EN TEXTO (null = vacía). */
  filas: (string | null)[][]
}

/** Error de parseo con código HTTP (400/413). */
export class ErrorParseo extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message)
  }
}

/** Celda → texto recortado (null si vacía). */
function celda(v: unknown): string | null {
  if (v === null || v === undefined) return null
  let s: string
  if (v instanceof Date) {
    // fechas de Excel: no aportan al inventario, se dejan en ISO corto
    s = v.toISOString().slice(0, 10)
  } else if (typeof v === 'object') {
    // celdas con fórmula/resultado: ExcelJS da {result, formula}
    const r = (v as { result?: unknown }).result
    return celda(r ?? null)
  } else if (typeof v === 'number') {
    s = String(v)
  } else {
    s = String(v)
  }
  const limpio = s.replace(/\r?\n/g, ' ').trim()
  if (!limpio) return null
  return limpio.length > MAX_CELDA ? limpio.slice(0, MAX_CELDA) : limpio
}

/** Quita filas y columnas totalmente vacías de los bordes de la grilla. */
function recortarVacias(filas: (string | null)[][]): (string | null)[][] {
  const grid0 = filas.filter((f) => f.some((c) => c !== null))
  if (grid0.length === 0) return []
  // columnas vacías al final (comunes en Excels con formato sobrante)
  const ancho = Math.max(...grid0.map((f) => f.length))
  const grid = grid0.map((f) => [...f, ...Array(ancho - f.length).fill(null)])
  let hasta = ancho
  while (hasta > 0 && grid.every((f) => f[hasta - 1] === null)) hasta--
  return grid.map((f) => f.slice(0, hasta))
}

/** Parsea un .xlsx con ExcelJS. */
async function parsearXlsx(buffer: Buffer): Promise<ArchivoParseado> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  } catch {
    throw new ErrorParseo('El archivo .xlsx no se pudo leer: ¿está dañado o es un Excel antiguo (.xls)? Guarde como .xlsx e intente de nuevo.')
  }
  const hojas: Hoja[] = []
  const avisos: string[] = []
  for (const ws of wb.worksheets) {
    if (ws.state && ws.state !== 'visible') continue // ocultas no cuentan
    if (hojas.length >= MAX_HOJAS) {
      avisos.push(`El libro tiene más de ${MAX_HOJAS} hojas: solo se analizan las primeras ${MAX_HOJAS}.`)
      break
    }
    const filas: (string | null)[][] = []
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as unknown[]).slice(1) // [0] es undefined en ExcelJS
      filas.push(vals.map(celda))
    })
    const grid = recortarVacias(filas)
    if (grid.length > 0) hojas.push({ nombre: ws.name, filas: grid })
  }
  if (hojas.length === 0) throw new ErrorParseo('El archivo Excel no tiene datos en sus hojas visibles.')
  return { origen: 'EXCEL', hojas, avisos }
}

/** Parsea CSV/TXT/texto pegado con PapaParse (autodetecta separador). */
function parsearTexto(contenido: string, origen: ArchivoParseado['origen']): ArchivoParseado {
  const res = Papa.parse<string[]>(contenido, {
    skipEmptyLines: 'greedy',
    delimiter: '', // autodetección
  })
  if (res.errors.length > 0 && res.data.length === 0) {
    throw new ErrorParseo('No se pudo interpretar el texto como tabla (CSV/TXT con separador).')
  }
  const filas = recortarVacias((res.data as unknown[][]).map((f) => f.map(celda)))
  if (filas.length === 0) throw new ErrorParseo('El texto no contiene filas con datos.')
  if (filas.length > MAX_FILAS) {
    throw new ErrorParseo(
      `La lista tiene ${filas.length.toLocaleString('es')} filas y el tope por lote es ${MAX_FILAS.toLocaleString('es')}. Parta los datos en lotes más pequeños.`,
      413
    )
  }
  return {
    origen,
    hojas: [{ nombre: origen === 'CSV' ? 'archivo.csv' : 'texto', filas }],
    avisos:
      res.errors.length > 0
        ? [`${res.errors.length} celdas quedaron mal formadas (comillas sin cerrar); revise el resultado.`]
        : [],
  }
}

/** BOM + detección básica de encoding (UTF-8 con BOM, UTF-16 o texto). */
function decodificar(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.toString('utf16le') // UTF-16 LE con BOM (exportaciones de Excel)
  }
  return buffer.toString('utf8').replace(/^\uFEFF/, '')
}

/**
 * Etapa 1 del pipeline: archivo → grilla cruda.
 * `nombreArchivo` solo se usa para elegir el parser por extensión.
 */
export async function parsearArchivo(nombreArchivo: string, buffer: Buffer): Promise<ArchivoParseado> {
  if (buffer.byteLength === 0) throw new ErrorParseo('El archivo está vacío.')
  if (buffer.byteLength > MAX_BYTES) {
    throw new ErrorParseo(`El archivo pesa ${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB: el tope es 10 MB. Parta los datos en varios archivos.`, 413)
  }
  const ext = nombreArchivo.toLowerCase().split('.').pop() ?? ''
  let out: ArchivoParseado
  if (ext === 'xlsx' || ext === 'xlsm') {
    out = await parsearXlsx(buffer)
  } else if (ext === 'csv' || ext === 'txt') {
    out = parsearTexto(decodificar(buffer), ext === 'csv' ? 'CSV' : 'TXT')
  } else if (ext === 'xls') {
    throw new ErrorParseo('Formato .xls antiguo no soportado: abra el archivo en Excel y guárdelo como .xlsx o .csv.')
  } else {
    throw new ErrorParseo(`Extensión «.${ext}» no soportada. Use .xlsx, .csv o .txt.`)
  }
  const totalFilas = out.hojas.reduce((n, h) => n + h.filas.length, 0)
  if (totalFilas > MAX_FILAS) {
    throw new ErrorParseo(
      `El archivo tiene ${totalFilas.toLocaleString('es')} filas y el tope por lote es ${MAX_FILAS.toLocaleString('es')}. Parta los datos en lotes más pequeños.`,
      413
    )
  }
  return out
}

/** Texto pegado (o lista dictada en el chat) → grilla. */
export function parsearPegado(texto: string, origen: 'PEGADO' | 'CHAT' = 'PEGADO'): ArchivoParseado {
  if (!texto.trim()) throw new ErrorParseo('El texto está vacío.')
  if (texto.length > MAX_BYTES) throw new ErrorParseo('El texto pegado supera los 10 MB.', 413)
  return parsearTexto(texto, origen)
}

/** Etapa 1 desde un FormData de la API: archivo adjunto o texto pegado. */
export async function parsearFormulario(form: FormData): Promise<ArchivoParseado> {
  const archivo = form.get('archivo')
  const texto = form.get('texto')
  if (archivo instanceof File && archivo.size > 0) {
    return parsearArchivo(archivo.name, Buffer.from(await archivo.arrayBuffer()))
  }
  if (typeof texto === 'string' && texto.trim()) {
    return parsearPegado(texto.slice(0, 500_000))
  }
  throw new ErrorParseo('Adjunte un archivo (.xlsx/.csv/.txt) o pegue el texto de la lista')
}
