// F6 · Rol de Postgres de SOLO LECTURA para la pregunta libre (plan §6
// Fase 2): "el peor caso de un fallo del validador es leer de más, nunca
// escribir".
//
// Qué crea (idempotente, seguro de re-ejecutar):
//  1. Esquema `ia` con UNA VISTA por tabla de negocio expuesta al modelo,
//     SIN columnas sensibles (Usuario sin passwordHash; nada de AiConfig,
//     AuditLog, PlantillaTicket, AiConversacion/AiMensaje/AiInforme ni
//     ImportacionLote/Fila). La pregunta libre solo puede referirse a
//     `ia`."Tabla" — el catálogo del prompt y el validador lo exigen.
//  2. Rol `te_reparo_ia` LOGIN con USAGE en `ia` y SELECT solo sobre esas
//     vistas: sin SELECT en `public`, sin escrituras posibles.
//
// Uso:
//   bun scripts/rol-lectura.ts            # crea/actualiza rol + vistas
//   bun scripts/rol-lectura.ts --verificar # comprueba permisos sin crear
//
// Producción: correrlo una vez con el usuario dueño de las tablas (o un
// superuser). La API usa el rol vía DATABASE_URL_LECTURA (ver .env.example);
// si no está definida y la conexión local por trust falla, la pregunta libre
// degrada a la conexión principal PROTEGIDA SOLO POR EL VALIDADOR (queda
// registrado en la auditoría).
import { Client } from 'pg'

const URL_BD = process.env.DATABASE_URL ?? 'postgresql://tereparo@localhost:5432/tereparo?schema=public'
const ROL = 'te_reparo_ia'
const soloVerificar = process.argv.includes('--verificar')

// Vistas del esquema ia: nombre → SELECT interno (columnas explícitas para
// que una columna nueva sensible en public NUNCA filtre por descuido).
const VISTAS: Array<{ nombre: string; sql: string }> = [
  { nombre: 'Taller', sql: `SELECT "id","nombre","direccion","telefono","activo","createdAt" FROM public."Taller"` },
  { nombre: 'Usuario', sql: `SELECT "id","nombre","username","rol","tallerId","activo","createdAt" FROM public."Usuario"` },
  { nombre: 'Operario', sql: `SELECT "id","nombre","rama","activo","createdAt" FROM public."Operario"` },
  {
    nombre: 'Producto',
    sql: `SELECT "id","tallerId","codigoInterno","codigoBarras","categoria","nombre","tipo","cantidad","costo","unidad","stockMinimo","precio","monedaPrecio","pagoOperarioTipo","pagoOperarioValor","garantiaDias","activo","createdAt","updatedAt" FROM public."Producto"`,
  },
  {
    nombre: 'MovimientoInventario',
    sql: `SELECT "id","productoId","tipo","cantidad","costoUnitario","usuarioId","ventaId","transferenciaId","devolucionId","nota","fecha" FROM public."MovimientoInventario"`,
  },
  {
    nombre: 'Transferencia',
    sql: `SELECT "id","tallerOrigenId","tallerDestinoId","productoId","cantidad","usuarioId","fecha","nota" FROM public."Transferencia"`,
  },
  { nombre: 'Cliente', sql: `SELECT "id","nombre","telefono","ci","fechaRegistro" FROM public."Cliente"` },
  {
    nombre: 'Venta',
    sql: `SELECT "id","codigo","tallerId","clienteId","vendedorUsuarioId","estado","fecha","totalCUP","tasaUSDSnapshot","tasaEURSnapshot","ventaMostrador" FROM public."Venta"`,
  },
  {
    nombre: 'VentaItem',
    sql: `SELECT "id","ventaId","productoId","cantidad","precioUnitario","monedaPrecio","precioUnitarioCUP","subtotalCUP","operarioId","garantiaDiasSnapshot","cantidadDevuelta","precioOriginal","precioEditado","costoAdicional","descripcionAdicional" FROM public."VentaItem"`,
  },
  {
    nombre: 'PagoVenta',
    sql: `SELECT "id","ventaId","metodo","moneda","monto","tasaAplicada","montoCUP","referencia" FROM public."PagoVenta"`,
  },
  {
    nombre: 'Devolucion',
    sql: `SELECT "id","ventaId","usuarioId","fecha","motivo","totalCUP","codigo" FROM public."Devolucion"`,
  },
  {
    nombre: 'DevolucionItem',
    sql: `SELECT "id","devolucionId","ventaItemId","cantidad","motivo","destino" FROM public."DevolucionItem"`,
  },
  {
    nombre: 'Garantia',
    sql: `SELECT "id","ventaItemId","fechaReclamo","descripcion","tipo" FROM public."Garantia"`,
  },
  {
    nombre: 'LiquidacionOperario',
    sql: `SELECT "id","tallerId","fecha","estado","totalCUP","cerradaPor","fechaCierre" FROM public."LiquidacionOperario"`,
  },
  {
    nombre: 'LiquidacionLinea',
    sql: `SELECT "id","liquidacionId","operarioId","montoCUP" FROM public."LiquidacionLinea"`,
  },
  {
    nombre: 'PagoLiquidacion',
    sql: `SELECT "id","liquidacionId","operarioId","montoCUP","fechaPago","comprobanteCodigo" FROM public."PagoLiquidacion"`,
  },
  {
    nombre: 'AjusteLiquidacion',
    sql: `SELECT "id","liquidacionId","operarioId","montoCUP","motivo","devolucionId" FROM public."AjusteLiquidacion"`,
  },
  { nombre: 'TasaCambio', sql: `SELECT "id","moneda","valorCUP","fechaVigencia","actualizadoPor" FROM public."TasaCambio"` },
  { nombre: 'Ajuste', sql: `SELECT "clave","valor","updatedAt" FROM public."Ajuste"` },
]

async function main(): Promise<void> {
  const c = new Client({ connectionString: URL_BD })
  await c.connect()
  try {
    if (soloVerificar) {
      const r = await c.query(
        `SELECT has_schema_privilege($1, 'ia', 'USAGE') AS uso_ia,
                has_table_privilege($1, 'public."Usuario"', 'SELECT') AS lectura_public,
                count(*) FILTER (WHERE table_schema = 'ia') AS vistas
           FROM information_schema.tables WHERE table_schema IN ('ia','public')`,
        [ROL]
      )
      const fila = r.rows[0] as { uso_ia: boolean; lectura_public: boolean; vistas: string }
      console.log(`Rol ${ROL}: USAGE en ia = ${fila.uso_ia} · SELECT en public.Usuario = ${fila.lectura_public} · vistas en ia = ${fila.vistas}`)
      return
    }

    // 1. Esquema + vistas (CREATE OR REPLACE: columnas fijadas aquí arriba).
    await c.query('CREATE SCHEMA IF NOT EXISTS ia')
    for (const v of VISTAS) {
      await c.query(`CREATE OR REPLACE VIEW ia."${v.nombre}" AS ${v.sql}`)
    }
    console.log(`✓ esquema ia con ${VISTAS.length} vistas`)

    // 2. Rol de solo lectura (sin password: local auth=trust; en producción
    //    el desplegador le pone contraseña y la exporta en DATABASE_URL_LECTURA).
    await c.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${ROL}') THEN
        CREATE ROLE ${ROL} LOGIN CONNECTION LIMIT 3;
      END IF;
    END $$`)
    await c.query(`GRANT USAGE ON SCHEMA ia TO ${ROL}`)
    await c.query(`GRANT SELECT ON ALL TABLES IN SCHEMA ia TO ${ROL}`)
    // Blindaje explícito: ni lectura ni siquiera resolución de nombres en public.
    await c.query(`REVOKE ALL ON SCHEMA public FROM ${ROL}`)
    await c.query(`REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM ${ROL}`)
    console.log(`✓ rol ${ROL}: USAGE+SELECT solo en ia (public revocado)`)

    // 3. Verificación en vivo: el rol NO puede leer public, SÍ puede leer ia.
    const prueba = await c.query(`SELECT has_table_privilege('${ROL}', 'public."Usuario"', 'SELECT') AS publico,
                                         has_table_privilege('${ROL}', 'ia."Producto"', 'SELECT') AS ia`)
    const p = prueba.rows[0] as { publico: boolean; ia: boolean }
    if (p.publico || !p.ia) throw new Error(`Verificación de permisos falló: public=${p.publico} ia=${p.ia}`)
    console.log('✓ verificado: sin acceso a public, con lectura en ia')
    console.log(`\nVistas expuestas: ${VISTAS.map((v) => v.nombre).join(', ')}`)
  } finally {
    await c.end()
  }
}

main().catch((e) => {
  console.error('✗ ' + (e instanceof Error ? e.message : String(e)))
  process.exit(1)
})
