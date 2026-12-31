// Núcleo de la pregunta libre (F6, plan docs/PLAN-MODULO-IA.md §6 Fase 2):
// "Pregúntale a tus datos" — el modelo recibe el catálogo mínimo de
// tablas/columnas + la pregunta → genera UNA sentencia SQL → VALIDADOR
// OBLIGATORIO → se ejecuta con un rol de solo lectura → los resultados
// vuelven al modelo para redactar la respuesta.
//
//  · CATALOGO_SQL: las 19 vistas del esquema `ia` (creadas por
//    scripts/rol-lectura.ts, SIN columnas sensibles: Usuario sin
//    passwordHash, nada de AiConfig/AuditLog/…). Es lo ÚNICO que el
//    modelo puede mencionar.
//  · promptGeneracionSql(): catálogo + pregunta + alcance → SQL.
//  · validarSql(): la aduana obligatoria — una sola sentencia, solo
//    SELECT/WITH, sin comentarios, palabras prohibidas (escritura,
//    funciones peligrosas), solo tablas/columnas del catálogo, sin
//    public/pg_catalog, LIMIT acotado e inyectado, tallerId forzado
//    cuando el alcance es un solo taller.
//  · ejecutarConsulta(): rol te_reparo_ia (lo peor que puede pasar es
//    leer de más) con statement_timeout; fallback a la conexión
//    principal PROTEGIDA SOLO POR EL VALIDADOR (queda registrado).
//  · promptRedaccion(): la respuesta con cifras EXACTAS de los resultados.
//
// Funciones puras y exportadas para tests sin servidor
// (scripts/probar-pregunta-f6.ts).
import { Client } from 'pg'
import { db } from '@/lib/db'

// ============================================================
// Catálogo del esquema ia (vistas de solo lectura)
// ============================================================
export interface TablaCatalogo {
  nombre: string
  /** Línea compacta para el prompt del modelo. */
  linea: string
  /** Columnas expuestas (identificadores permitidos en el SQL). */
  columnas: string[]
  /** ¿Tiene columna tallerId que hay que forzar? */
  tieneTaller: boolean
}

export const CATALOGO_SQL: TablaCatalogo[] = [
  { nombre: 'Taller', tieneTaller: true, linea: 'id, nombre, direccion, telefono, activo', columnas: ['id', 'nombre', 'direccion', 'telefono', 'activo', 'createdAt'] },
  { nombre: 'Usuario', tieneTaller: true, linea: 'id, nombre, username, rol (ADMIN|VENDEDOR|VENDEDOR_ONLINE), tallerId, activo', columnas: ['id', 'nombre', 'username', 'rol', 'tallerId', 'activo', 'createdAt'] },
  { nombre: 'Operario', tieneTaller: false, linea: 'id, nombre, rama (VENDEDOR|INFORMATICO|ELECTRONICO|ADMIN), activo — técnicos que ejecutan los trabajos', columnas: ['id', 'nombre', 'rama', 'activo', 'createdAt'] },
  { nombre: 'Producto', tieneTaller: true, linea: 'id, tallerId, codigoInterno, codigoBarras, categoria, nombre, tipo (VENTA|SERVICIO_ELECTRONICA|SERVICIO_INFORMATICA), cantidad (stock), costo, unidad, stockMinimo, precio, monedaPrecio (CUP|USD|EUR), pagoOperarioTipo, pagoOperarioValor, garantiaDias, activo', columnas: ['id', 'tallerId', 'codigoInterno', 'codigoBarras', 'categoria', 'nombre', 'tipo', 'cantidad', 'costo', 'unidad', 'stockMinimo', 'precio', 'monedaPrecio', 'pagoOperarioTipo', 'pagoOperarioValor', 'garantiaDias', 'activo', 'createdAt', 'updatedAt'] },
  { nombre: 'MovimientoInventario', tieneTaller: false, linea: 'id, productoId, tipo (ENTRADA|VENTA|DEVOLUCION_DEFECTUOSO|BAJA_DEFECTUOSO|AJUSTE|TRANSFERENCIA_SALIDA|TRANSFERENCIA_ENTRADA), cantidad, costoUnitario, usuarioId, ventaId, transferenciaId, devolucionId, nota, fecha — historial completo del stock (JOIN con Producto para el taller)', columnas: ['id', 'productoId', 'tipo', 'cantidad', 'costoUnitario', 'usuarioId', 'ventaId', 'transferenciaId', 'devolucionId', 'nota', 'fecha'] },
  { nombre: 'Transferencia', tieneTaller: false, linea: 'id, tallerOrigenId, tallerDestinoId, productoId, cantidad, usuarioId, fecha, nota — envíos entre talleres', columnas: ['id', 'tallerOrigenId', 'tallerDestinoId', 'productoId', 'cantidad', 'usuarioId', 'fecha', 'nota'] },
  { nombre: 'Cliente', tieneTaller: false, linea: 'id, nombre, telefono, ci, fechaRegistro', columnas: ['id', 'nombre', 'telefono', 'ci', 'fechaRegistro'] },
  { nombre: 'Venta', tieneTaller: true, linea: 'id, codigo, tallerId, clienteId, vendedorUsuarioId, estado (COMPLETADA|DEVUELTA_PARCIAL|DEVUELTA_TOTAL), fecha, totalCUP (todo convertido a CUP con la tasa del momento), tasaUSDSnapshot, tasaEURSnapshot, ventaMostrador', columnas: ['id', 'codigo', 'tallerId', 'clienteId', 'vendedorUsuarioId', 'estado', 'fecha', 'totalCUP', 'tasaUSDSnapshot', 'tasaEURSnapshot', 'ventaMostrador'] },
  { nombre: 'VentaItem', tieneTaller: false, linea: 'id, ventaId, productoId, cantidad, precioUnitario, monedaPrecio, precioUnitarioCUP, subtotalCUP, operarioId, garantiaDiasSnapshot, cantidadDevuelta, precioOriginal, precioEditado, costoAdicional, descripcionAdicional (IMEI, falla…)', columnas: ['id', 'ventaId', 'productoId', 'cantidad', 'precioUnitario', 'monedaPrecio', 'precioUnitarioCUP', 'subtotalCUP', 'operarioId', 'garantiaDiasSnapshot', 'cantidadDevuelta', 'precioOriginal', 'precioEditado', 'costoAdicional', 'descripcionAdicional'] },
  { nombre: 'PagoVenta', tieneTaller: false, linea: 'id, ventaId, metodo (EFECTIVO|TRANSFERENCIA|ZELLE), moneda (CUP|USD|EUR), monto, tasaAplicada, montoCUP, referencia', columnas: ['id', 'ventaId', 'metodo', 'moneda', 'monto', 'tasaAplicada', 'montoCUP', 'referencia'] },
  { nombre: 'Devolucion', tieneTaller: false, linea: 'id, ventaId, usuarioId, fecha, motivo, totalCUP, codigo', columnas: ['id', 'ventaId', 'usuarioId', 'fecha', 'motivo', 'totalCUP', 'codigo'] },
  { nombre: 'DevolucionItem', tieneTaller: false, linea: 'id, devolucionId, ventaItemId, cantidad, motivo, destino (DEFECTUOSO)', columnas: ['id', 'devolucionId', 'ventaItemId', 'cantidad', 'motivo', 'destino'] },
  { nombre: 'Garantia', tieneTaller: false, linea: 'id, ventaItemId, fechaReclamo, descripcion, tipo (REPARACION|REEMPLAZO)', columnas: ['id', 'ventaItemId', 'fechaReclamo', 'descripcion', 'tipo'] },
  { nombre: 'LiquidacionOperario', tieneTaller: true, linea: 'id, tallerId, fecha, estado (ABIERTA|CERRADA), totalCUP, cerradaPor, fechaCierre — una por taller y día', columnas: ['id', 'tallerId', 'fecha', 'estado', 'totalCUP', 'cerradaPor', 'fechaCierre'] },
  { nombre: 'LiquidacionLinea', tieneTaller: false, linea: 'id, liquidacionId, operarioId, montoCUP', columnas: ['id', 'liquidacionId', 'operarioId', 'montoCUP'] },
  { nombre: 'PagoLiquidacion', tieneTaller: false, linea: 'id, liquidacionId, operarioId, montoCUP, fechaPago, comprobanteCodigo', columnas: ['id', 'liquidacionId', 'operarioId', 'montoCUP', 'fechaPago', 'comprobanteCodigo'] },
  { nombre: 'AjusteLiquidacion', tieneTaller: false, linea: 'id, liquidacionId, operarioId, montoCUP, motivo, devolucionId', columnas: ['id', 'liquidacionId', 'operarioId', 'montoCUP', 'motivo', 'devolucionId'] },
  { nombre: 'TasaCambio', tieneTaller: false, linea: 'id, moneda (USD|EUR), valorCUP, fechaVigencia — historial de tasas', columnas: ['id', 'moneda', 'valorCUP', 'fechaVigencia', 'actualizadoPor'] },
  { nombre: 'Ajuste', tieneTaller: false, linea: 'clave, valor, updatedAt — parámetros del negocio (p. ej. porcentajeAdmin)', columnas: ['clave', 'valor', 'updatedAt'] },
]

const TABLAS = new Set(CATALOGO_SQL.map((t) => t.nombre))
const COLUMNAS = new Set(CATALOGO_SQL.flatMap((t) => t.columnas))
const TABLAS_CON_TALLER = new Set(CATALOGO_SQL.filter((t) => t.tieneTaller).map((t) => t.nombre))

// ============================================================
// Prompt de generación de SQL
// ============================================================
export interface AlcancePregunta {
  tallerId: string | null // null = todos los talleres
  nombreTaller: string
}

/** System prompt: rol de generador SQL con las reglas duras. */
export function promptSqlSystem(alcance: AlcancePregunta): string {
  const catalogo = CATALOGO_SQL.map((t) => `· ia."${t.nombre}" (${t.linea})`).join('\n')
  const reglaTaller = alcance.tallerId
    ? `El alcance es UN SOLO taller (${alcance.nombreTaller}). TODA tabla del catálogo que tenga columna tallerId (Taller, Usuario, Producto, Venta, LiquidacionOperario) DEBE filtrarse por "tallerId" = '${alcance.tallerId}' — en el WHERE o en el JOIN, pero el literal tiene que aparecer. Para Transferencia usa "tallerOrigenId" o "tallerDestinoId" = '${alcance.tallerId}' según lo que pregunte.`
    : 'El alcance es TODOS los talleres: no filtres por tallerId; si ayuda, agrupa por tallerId para comparar.'
  return `Eres el generador de SQL de la aplicación "Te Reparo" (PostgreSQL). Recibes una pregunta del dueño del negocio en español y devuelves UNA sola consulta SELECT que la responda con los datos exactos.

Catálogo disponible (SOLO estas vistas del esquema ia — no existen otras tablas para ti):
${catalogo}

Reglas obligatorias:
1. UNA sola sentencia: SELECT … o WITH … SELECT …. Nada más: ni explicaciones, ni varias consultas, ni punto y coma intermedio.
2. Referencia las tablas SIEMPRE como ia."Nombre" (esquema ia, comillas dobles obligatorias por las mayúsculas). Nunca uses el esquema public ni pg_catalog ni information_schema.
3. Usa SOLO las columnas listadas en el catálogo. Si una columna no está, no la inventes.
4. ${reglaTaller}
5. PostgreSQL puro: fechas como 'YYYY-MM-DD', comparaciones de día con "fecha"::date, EXTRACT/DATE_TRUNC para períodos, ::numeric para aritmética con Decimales.
6. Remata siempre con ORDER BY útil y un LIMIT explícito (máximo 200; para "top N" usa exactamente N).
7. Cifras de dinero: los importes convertidos están en columnas …CUP; respeta la moneda original si la pregunta la pide (monto, precioUnitario).
8. Responde con el SQL dentro de un único bloque \`\`\`sql … \`\`\` y NADA más.`
}

/** User prompt con la pregunta. */
export function promptSqlUser(pregunta: string): string {
  return `Pregunta del dueño: ${pregunta}\n\nDevuelve el SQL (una sola sentencia SELECT).`
}

/** Extrae el SQL de la respuesta del modelo (bloque ```sql o texto plano). */
export function extraerSql(texto: string): string {
  const fence = texto.match(/```(?:sql)?\s*([\s\S]*?)```/i)
  const crudo = (fence ? fence[1] : texto).trim()
  return crudo
}

// ============================================================
// VALIDADOR — la aduana obligatoria (plan §6 Fase 2)
// ============================================================

/** Escrituras, DDL, transacciones y funciones peligrosas de Postgres. */
const PALABRAS_PROHIBIDAS = [
  'INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'TRUNCATE', 'GRANT', 'REVOKE',
  'CREATE', 'COPY', 'VACUUM', 'ANALYZE', 'REINDEX', 'CLUSTER', 'COMMENT', 'LOCK',
  'SET', 'RESET', 'CALL', 'DO', 'EXECUTE', 'EXPLAIN', 'LISTEN', 'NOTIFY', 'LOAD',
  'FETCH', 'INTO', 'PREPARE', 'DEALLOCATE', 'SAVEPOINT', 'BEGIN', 'COMMIT',
  'ROLLBACK', 'ABORT', 'PG_SLEEP', 'PG_READ_FILE', 'PG_READ_BINARY_FILE',
  'PG_LS_DIR', 'PG_STAT_FILE', 'PG_TERMINATE_BACKEND', 'PG_CANCEL_BACKEND',
  'DBLINK', 'DBLINK_EXEC', 'LO_IMPORT', 'LO_EXPORT', 'PG_ADVISORY_LOCK',
]

export const LIMITE_FILAS_MAX = 200
export const LIMITE_FILAS_DEFAULT = 100
const LARGO_SQL_MAX = 2000

export interface ResultadoValidacion {
  ok: boolean
  /** SQL final listo para ejecutar (con LIMIT garantizado). */
  sql: string
  /** Motivo del rechazo (para el reintento con feedback y para la UI). */
  error?: string
}

/**
 * Valida y normaliza el SQL generado. Fail-closed: ante la duda, rechaza.
 * `tallerId` se exige como literal cuando el alcance es un solo taller y
 * el SQL toca alguna tabla con esa columna.
 */
export function validarSql(
  crudo: string,
  alcance: AlcancePregunta
): ResultadoValidacion {
  const fallo = (error: string): ResultadoValidacion => ({ ok: false, sql: '', error })
  let sql = crudo.trim()

  if (!sql) return fallo('El SQL llegó vacío')
  if (sql.length > LARGO_SQL_MAX) return fallo('El SQL es demasiado largo (máximo 2000 caracteres)')

  // Sin comentarios ni dollar-quoting (vías clásicas de ocultar código).
  if (sql.includes('--') || sql.includes('/*')) return fallo('No se permiten comentarios (--) en el SQL')
  if (sql.includes('$$')) return fallo('No se permite dollar-quoting ($$) en el SQL')
  if (sql.includes('`')) return fallo('No se permiten backticks; use comillas dobles para los identificadores')

  // Una sola sentencia: se tolera UN punto y coma final, ninguno interno.
  sql = sql.replace(/;\s*$/, '')
  if (sql.includes(';')) return fallo('Solo se permite UNA sentencia; encontré punto y coma en medio')

  // Palabras prohibidas por límites de palabra (case-insensitive) — antes
  // del chequeo de inicio para que el feedback del reintento sea específico
  // ("INSERT prohibido" dice más que "debe empezar con SELECT").
  for (const p of PALABRAS_PROHIBIDAS) {
    const re = new RegExp(`\\b${p}\\b`, 'i')
    if (re.test(sql)) {
      return fallo(`Palabra prohibida en un SELECT de solo lectura: ${p}. Reformule la consulta sin ella.`)
    }
  }

  // Solo SELECT o WITH.
  if (!/^(select|with)\b/i.test(sql)) return fallo('La consulta debe empezar con SELECT o WITH')

  // Esquemas vetados: solo ia.
  if (/\b(public|pg_catalog|pg_temp\d*|information_schema)\s*\./i.test(sql)) {
    return fallo('Esquema no permitido: use únicamente las vistas del esquema ia (ia."Tabla")')
  }

  // Identificadores entre comillas dobles: tabla del catálogo, columna del
  // catálogo o el propio esquema "ia". Cualquier otra cosa → rechazo.
  const entreComillas = sql.match(/"([^"]+)"/g) ?? []
  for (const crudo2 of entreComillas) {
    const id = crudo2.slice(1, -1)
    if (!TABLAS.has(id) && !COLUMNAS.has(id) && id !== 'ia') {
      return fallo(`Identificador "${id}" fuera del catálogo: use solo las vistas ia."…" y sus columnas documentadas`)
    }
  }

  // Tablas referenciadas (con comillas; el prompt exige calificar así).
  const referenciadas = new Set(
    (sql.match(/"([A-Z][A-Za-z]+)"/g) ?? []).map((x) => x.slice(1, -1)).filter((x) => TABLAS.has(x))
  )
  if (referenciadas.size === 0) {
    return fallo('No se referencia ninguna vista del catálogo: califique las tablas como ia."Nombre"')
  }

  // tallerId forzado (plan: "tallerId forzado"): si el alcance es un taller
  // y el SQL toca una tabla con tallerId, el literal debe aparecer.
  if (alcance.tallerId) {
    const tocaTaller = [...referenciadas].some((t) => TABLAS_CON_TALLER.has(t))
    const literal = `'${alcance.tallerId}'`
    if (tocaTaller && !sql.includes(literal)) {
      return fallo(
        `La consulta toca tablas con tallerId pero no filtra por el taller activo: añada "tallerId" = ${literal} en el WHERE o el JOIN`
      )
    }
  }

  // LIMIT: inyección o recorte (nunca más de LIMITE_FILAS_MAX).
  const limitOffset = sql.match(/\blimit\s+(\d+)\s*,\s*(\d+)/i)
  if (limitOffset) return fallo('Sintaxis LIMIT offset, número no válida en PostgreSQL: use LIMIT n (y OFFSET m si lo necesita)')
  const conLimit = sql.match(/\blimit\s+(\d+)/i)
  if (conLimit) {
    const n = parseInt(conLimit[1], 10)
    if (n > LIMITE_FILAS_MAX) {
      sql = sql.replace(/\blimit\s+\d+/i, `LIMIT ${LIMITE_FILAS_MAX}`)
    }
  } else {
    sql = `${sql}\nLIMIT ${LIMITE_FILAS_DEFAULT}`
  }

  return { ok: true, sql }
}

// ============================================================
// Ejecución — rol de solo lectura con fallback registrado
// ============================================================
export type ViaEjecucion = 'ROL_LECTURA' | 'FALLBACK_VALIDADOR'

export interface ResultadoConsulta {
  columnas: string[]
  filas: Array<Record<string, string | number | null>>
  totalFilas: number
  duracionMs: number
  via: ViaEjecucion
}

/** Valor SQL → primitivo corto para el modelo y la tarjeta. */
function celda(valor: unknown, max = 200): string | number | null {
  if (valor === null || valor === undefined) return null
  if (typeof valor === 'number') return valor
  if (valor instanceof Date) return valor.toISOString()
  const s = String(valor)
  return s.length > max ? `${s.slice(0, max)}…` : s
}

/** ¿La URL de solo lectura conecta? (cacheado 5 min para no probar en cada pregunta). */
const cacheRol = { ok: null as boolean | null, at: 0 }

async function urlLecturaDisponible(): Promise<boolean> {
  const ahora = Date.now()
  if (cacheRol.ok !== null && ahora - cacheRol.at < 5 * 60_000) return cacheRol.ok
  let ok = false
  if (process.env.DATABASE_URL_LECTURA) {
    ok = true // se prueba de verdad en ejecutarConsulta; aquí solo se declara
  } else {
    // Local: trust auth permite conectar sin password como te_reparo_ia.
    try {
      const c = new Client({ connectionString: 'postgresql://te_reparo_ia@localhost:5432/tereparo' })
      await c.connect()
      await c.query('SELECT 1')
      await c.end()
      ok = true
    } catch {
      ok = false
    }
  }
  cacheRol.ok = ok
  cacheRol.at = ahora
  return ok
}

/**
 * Ejecuta el SQL VALIDADO con statement_timeout. Vía preferida: rol
 * te_reparo_ia (solo puede leer el esquema ia). Fallback: transacción de
 * Prisma con SET LOCAL statement_timeout — protegida SOLO por el validador,
 * y se hace constar en la respuesta (via = FALLBACK_VALIDADOR).
 */
export async function ejecutarConsulta(sqlValidado: string): Promise<ResultadoConsulta> {
  const inicio = Date.now()

  // 1. Vía rol de solo lectura.
  if (await urlLecturaDisponible()) {
    const url = process.env.DATABASE_URL_LECTURA ?? 'postgresql://te_reparo_ia@localhost:5432/tereparo'
    try {
      const c = new Client({ connectionString: url })
      await c.connect()
      try {
        await c.query("SET statement_timeout = '8s'")
        const r = await c.query(sqlValidado)
        const columnas = r.fields.map((f) => f.name)
        const filas = r.rows.map((fila: Record<string, unknown>) => {
          const limpia: Record<string, string | number | null> = {}
          for (const col of columnas) limpia[col] = celda(fila[col])
          return limpia
        })
        return { columnas, filas, totalFilas: filas.length, duracionMs: Date.now() - inicio, via: 'ROL_LECTURA' }
      } finally {
        await c.end()
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (/permission denied|ECONNREFUSED|authentication|timeout expired/i.test(msg)) {
        // El rol no sirve en este entorno → re-probar más tarde y degradar
        // al fallback; la consulta en sí no es el problema.
        cacheRol.ok = null
      } else {
        throw e // error de SQL propio de la consulta → reintento con feedback
      }
    }
  }

  // 2. Fallback: transacción Prisma con timeout local.
  const filasCrudas = await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '8s'")
      return tx.$queryRawUnsafe(sqlValidado)
    },
    { timeout: 15_000 }
  )
  const primera = (filasCrudas as Array<Record<string, unknown>>)[0] ?? {}
  const columnas = Object.keys(primera)
  const filas = (filasCrudas as Array<Record<string, unknown>>).map((fila) => {
    const limpia: Record<string, string | number | null> = {}
    for (const col of columnas) limpia[col] = celda(fila[col])
    return limpia
  })
  return { columnas, filas, totalFilas: filas.length, duracionMs: Date.now() - inicio, via: 'FALLBACK_VALIDADOR' }
}

// ============================================================
// Redacción de la respuesta
// ============================================================

/** Tabla markdown compacta de los resultados para el prompt de redacción. */
export function tablaMarkdown(
  columnas: string[],
  filas: Array<Record<string, string | number | null>>,
  maxFilas = 50,
  maxCelda = 80
): string {
  if (columnas.length === 0) return '(la consulta no devolvió columnas)'
  const recorte = (v: string | number | null) => {
    const s = v === null ? '—' : String(v)
    return s.length > maxCelda ? `${s.slice(0, maxCelda)}…` : s
  }
  const cabeza = `| ${columnas.join(' | ')} |`
  const separador = `| ${columnas.map(() => '---').join(' | ')} |`
  const cuerpo = filas
    .slice(0, maxFilas)
    .map((f) => `| ${columnas.map((c) => recorte(f[c])).join(' | ')} |`)
    .join('\n')
  const nota = filas.length > maxFilas ? `\n(mostrando ${maxFilas} de ${filas.length} filas)` : ''
  return `${cabeza}\n${separador}\n${cuerpo}${nota}`
}

export function promptRedaccion(pregunta: string, consulta: ResultadoConsulta, alcance: AlcancePregunta): { system: string; user: string } {
  return {
    system: `Eres el analista de datos de "Te Reparo" (talleres de reparación en Cuba). Responde la pregunta del dueño con las cifras EXACTAS de RESULTADOS: no calcules nada que no esté ahí ni inventes números. Español cubano sobrio y profesional, markdown simple. Estructura: 1) respuesta directa a la pregunta en una o dos frases; 2) el detalle que respalda la respuesta (una tabla corta o lista si aporta); 3) si los datos no alcanzan para responder o el resultado está vacío, dilo con claridad y sugiere qué consultar. Sé breve: máximo unas 200 palabras salvo que la tabla misma sea la respuesta.`,
    user: `PREGUNTA: ${pregunta}

ALCANCE: ${alcance.tallerId ? `solo el taller ${alcance.nombreTaller}` : 'todos los talleres'}

RESULTADOS de la consulta (${consulta.totalFilas} filas, ${consulta.duracionMs} ms):
${tablaMarkdown(consulta.columnas, consulta.filas)}

SQL ejecutado (para tu contexto, no lo repitas salvo que ayude):
${consulta.columnas.length > 0 ? 'SELECT …' : '(sin columnas)'}

Responde la pregunta con esos resultados.`,
  }
}

/** Título corto para el informe LIBRE (capitaliza la primera letra real). */
export function tituloDePregunta(pregunta: string): string {
  const limpio = pregunta.replace(/\s+/g, ' ').trim()
  const idx = limpio.search(/[a-záéíóúüñ]/i) // salta ¿¡… iniciales
  const mayus = idx < 0 ? limpio : limpio.slice(0, idx) + limpio.charAt(idx).toUpperCase() + limpio.slice(idx + 1)
  return mayus.length <= 80 ? mayus : `${mayus.slice(0, 77)}…`
}
