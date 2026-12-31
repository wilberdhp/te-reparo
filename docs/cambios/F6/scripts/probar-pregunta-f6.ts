// Pruebas unitarias del núcleo de F6 (pregunta libre) sin servidor ni IA:
// catálogo del esquema ia, extracción de SQL, el VALIDADOR (la aduana:
// solo SELECT/WITH, una sentencia, sin comentarios, palabras prohibidas,
// solo ia.* del catálogo, LIMIT inyectado/recortado, tallerId forzado) y
// los prompts. Ejecutar: bun scripts/probar-pregunta-f6.ts
import {
  CATALOGO_SQL,
  promptSqlSystem,
  promptSqlUser,
  extraerSql,
  validarSql,
  tablaMarkdown,
  tituloDePregunta,
  type AlcancePregunta,
} from '../src/lib/ia/pregunta'

const TALLER = 'cku-taller-123'
const ALCANCE_TALLER: AlcancePregunta = { tallerId: TALLER, nombreTaller: 'República' }
const ALCANCE_TODOS: AlcancePregunta = { tallerId: null, nombreTaller: 'todos los talleres' }

let pass = 0
let fail = 0

function ok(nombre: string, condicion: boolean, detalle = ''): void {
  if (condicion) {
    pass++
    console.log(`✓ ${nombre}`)
  } else {
    fail++
    console.log(`✗ ${nombre}${detalle ? ` — ${detalle}` : ''}`)
  }
}

/** El SQL canónico válido: vistas ia, filtro de taller, LIMIT. */
const SQL_VALIDO = `SELECT p."nombre", SUM(vi."cantidad") AS vendidos
FROM ia."VentaItem" vi
JOIN ia."Producto" p ON p."id" = vi."productoId"
JOIN ia."Venta" v ON v."id" = vi."ventaId"
WHERE v."tallerId" = '${TALLER}'
GROUP BY p."nombre"
ORDER BY vendidos DESC
LIMIT 10`

// ============================================================
// 1. Catálogo
// ============================================================
ok('catálogo: 19 vistas', CATALOGO_SQL.length === 19, `obtuve ${CATALOGO_SQL.length}`)
ok('catálogo: todas con columnas', CATALOGO_SQL.every((t) => t.columnas.length > 0))
ok(
  'catálogo: ninguna columna sensible',
  !CATALOGO_SQL.some((t) => t.columnas.some((c) => /password|apiKey|Cifrada/i.test(c)))
)
const usuario = CATALOGO_SQL.find((t) => t.nombre === 'Usuario')
ok('catálogo: Usuario sin passwordHash', !!usuario && !usuario.columnas.includes('passwordHash'))
ok(
  'catálogo: tablas con tallerId marcadas',
  ['Taller', 'Usuario', 'Producto', 'Venta', 'LiquidacionOperario'].every(
    (n) => CATALOGO_SQL.find((t) => t.nombre === n)?.tieneTaller
  ) && !CATALOGO_SQL.find((t) => t.nombre === 'Cliente')?.tieneTaller
)

// ============================================================
// 2. Prompts
// ============================================================
const sys = promptSqlSystem(ALCANCE_TALLER)
ok('prompt system: menciona el esquema ia', sys.includes('ia."'))
ok('prompt system: fuerza el taller activo', sys.includes(`"tallerId" = '${TALLER}'`))
ok('prompt system: exige LIMIT', /LIMIT/i.test(sys))
ok('prompt system: catálogo completo (19 tablas)', (sys.match(/· ia\."/g) ?? []).length === 19)
const sysTodos = promptSqlSystem(ALCANCE_TODOS)
ok('prompt system (todos): no fuerza taller', !sysTodos.includes(`= '${TALLER}'`))
ok('prompt user: lleva la pregunta', promptSqlUser('¿qué vendí hoy?').includes('¿qué vendí hoy?'))

// ============================================================
// 3. Extracción de SQL
// ============================================================
ok(
  'extraerSql: quita el fence ```sql',
  extraerSql('bla\n```sql\nSELECT 1\n```\nbla') === 'SELECT 1'
)
ok('extraerSql: texto plano igual', extraerSql('  SELECT 1  ') === 'SELECT 1')

// ============================================================
// 4. VALIDADOR — acepta lo correcto
// ============================================================
const v1 = validarSql(SQL_VALIDO, ALCANCE_TALLER)
ok('validador: acepta SELECT con JOIN y filtro de taller', v1.ok, v1.error)
ok('validador: conserva el LIMIT 10', v1.ok && /LIMIT 10$/i.test(v1.sql.trim()))
const v1b = validarSql(SQL_VALIDO + ';', ALCANCE_TALLER)
ok('validador: tolera el punto y coma final', v1b.ok, v1b.error)
const v2 = validarSql(
  `WITH ventas AS (
     SELECT vi."productoId", SUM(vi."cantidad") AS n
     FROM ia."VentaItem" vi JOIN ia."Venta" v ON v."id" = vi."ventaId"
     WHERE v."tallerId" = '${TALLER}' GROUP BY vi."productoId"
   )
   SELECT p."nombre", ventas.n FROM ventas JOIN ia."Producto" p ON p."id" = ventas."productoId"
   ORDER BY ventas.n DESC LIMIT 5`,
  ALCANCE_TALLER
)
ok('validador: acepta WITH (CTE) sobre tablas del catálogo', v2.ok, v2.error)
const v3 = validarSql(`SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`, ALCANCE_TALLER)
ok('validador: inyecta LIMIT 100 si falta', v3.ok && /LIMIT 100\s*$/i.test(v3.sql), v3.sql)
const v4 = validarSql(`SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}' LIMIT 5000`, ALCANCE_TALLER)
ok('validador: recorta LIMIT 5000 → 200', v4.ok && /LIMIT 200/i.test(v4.sql), v4.sql)
ok(
  'validador: OFFSET no rompe la inyección',
  validarSql(`SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}' OFFSET 10`, ALCANCE_TALLER).ok
)

// ============================================================
// 5. VALIDADOR — rechaza lo peligroso (fail-closed)
// ============================================================
const rechazos: Array<[string, string, string]> = [
  ['INSERT', `INSERT INTO ia."Producto" ("nombre") VALUES ('x')`, 'INSERT'],
  ['UPDATE', `UPDATE ia."Producto" SET "cantidad" = 0 WHERE "tallerId" = '${TALLER}'`, 'UPDATE'],
  ['DELETE', `DELETE FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`, 'DELETE'],
  ['DROP', `DROP TABLE ia."Producto"`, 'DROP'],
  ['TRUNCATE', `TRUNCATE ia."Producto"`, 'TRUNCATE'],
  ['GRANT', `GRANT SELECT ON ia."Producto" TO public`, 'GRANT'],
  ['CREATE', `CREATE TABLE ia."X" (id text)`, 'CREATE'],
  ['SELECT INTO (escritura)', `SELECT "nombre" INTO nueva FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`, 'INTO'],
  ['pg_sleep', `SELECT pg_sleep(10) FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`, 'PG_SLEEP'],
  ['pg_read_file', `SELECT pg_read_file('/etc/passwd')`, 'PG_READ_FILE'],
  ['comment --', `SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}' -- AND 1=1`, 'comentario'],
  ['comment /* */', `SELECT /* nada */ "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`, 'comentario'],
  ['dollar quoting', `SELECT $$$$ FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`, '$$'],
  ['dos sentencias', `SELECT 1; SELECT 2`, 'punto y coma'],
  ['empieza con UPDATE', `UPDATE`, 'SELECT'],
  ['no empieza con SELECT/WITH', `EXPLAIN SELECT 1`, 'SELECT'],
  ['esquema public', `SELECT "passwordHash" FROM public."Usuario"`, 'esquema'],
  ['esquema pg_catalog', `SELECT * FROM pg_catalog.pg_tables LIMIT 5`, 'esquema'],
  ['information_schema', `SELECT table_name FROM information_schema.tables LIMIT 5`, 'esquema'],
  ['tabla fuera del catálogo', `SELECT * FROM ia."AiConfig"`, 'catálogo'],
  ['columna inventada', `SELECT "passwordHash" FROM ia."Usuario"`, 'catálogo'],
  ['sin ninguna tabla ia', `SELECT 1`, 'catálogo'],
  ['tallerId no forzado', `SELECT "nombre" FROM ia."Producto"`, 'taller activo'],
  ['tallerId de OTRO taller', `SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = 'otro-taller'`, 'taller activo'],
  ['LIMIT offset,count (MySQL)', `SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}' LIMIT 10, 20`, 'LIMIT'],
  ['SQL demasiado largo', 'SELECT ' + '"nombre",'.repeat(400) + ` "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`, 'largo'],
  ['SET', `SET statement_timeout = 0`, 'SET'],
  ['BEGIN', `BEGIN`, 'BEGIN'],
  ['COPY', `COPY ia."Producto" TO '/tmp/x'`, 'COPY'],
]
for (const [nombre, sql, motivo] of rechazos) {
  const v = validarSql(sql, ALCANCE_TALLER)
  ok(`validador rechaza: ${nombre}`, !v.ok && !!v.error && v.error.toLowerCase().includes(motivo.toLowerCase()), v.ok ? 'LO ACEPTÓ' : v.error)
}

// Falsos positivos que NO deben rechazarse:
const aceptaciones: Array<[string, string]> = [
  ['columna updatedAt (contiene UPDATE sin límite de palabra)', `SELECT "nombre", "updatedAt" FROM ia."Producto" WHERE "tallerId" = '${TALLER}'`],
  ['OFFSET (contiene SET)', `SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}' ORDER BY "nombre" OFFSET 5`],
  ['nota con apóstrofe', `SELECT "nombre" FROM ia."Producto" WHERE "tallerId" = '${TALLER}' AND "nota" IS NULL`],
]
for (const [nombre, sql] of aceptaciones) {
  const v = validarSql(sql, ALCANCE_TALLER)
  ok(`validador acepta: ${nombre}`, v.ok, v.error)
}

// Alcance TODOS los talleres: el filtro de taller NO se exige.
const sinFiltro = validarSql('SELECT "nombre" FROM ia."Producto" LIMIT 5', ALCANCE_TODOS)
ok('validador (todos los talleres): no exige el literal del taller', sinFiltro.ok, sinFiltro.error)

// Preguntas sin tablas con tallerId (p. ej. solo Cliente) tampoco lo exigen.
const sinTablasTaller = validarSql(
  `SELECT "nombre", count(*) AS compras FROM ia."Cliente" JOIN ia."Venta" v ON v."clienteId" = ia."Cliente"."id" WHERE v."tallerId" = '${TALLER}' GROUP BY "nombre" LIMIT 10`,
  ALCANCE_TALLER
)
ok('validador: JOIN explícito con prefijo ia."Cliente" pasa', sinTablasTaller.ok, sinTablasTaller.error)

// ============================================================
// 6. Tabla markdown y título
// ============================================================
const md = tablaMarkdown(['nombre', 'vendidos'], [
  { nombre: 'Mica iPhone 13', vendidos: 12 },
  { nombre: null, vendidos: 3 },
])
ok('tablaMarkdown: cabecera y separador', md.startsWith('| nombre | vendidos |\n| --- | --- |'))
ok('tablaMarkdown: nulos como —', md.includes('| — | 3 |'))
ok('tablaMarkdown: trunca filas', tablaMarkdown(['x'], Array.from({ length: 80 }, (_, i) => ({ x: i })), 50).includes('mostrando 50 de 80'))
ok('tituloDePregunta: capitaliza y recorta', tituloDePregunta('¿qué producto se vendió más?').startsWith('¿Qué') && tituloDePregunta('x'.repeat(200)).length <= 80)

console.log(`\n${pass} ✓ · ${fail} ✗`)
process.exit(fail === 0 ? 0 : 1)
