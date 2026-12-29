// Semilla de datos de prueba para F3 (informes IA): crea ventas, pagos,
// una devolución parcial, garantías y stock muerto con fechas realistas
// para que las 5 plantillas de /api/ia/reportes tengan datos con qué
// probarse. SOLO para desarrollo; idempotente (se salta si ya hay ventas).
//
//   bun scripts/sembrar-datos-f3.ts [--force]
//
// Invariantes respetadas (igual que la API de ventas): movimiento VENTA
// con magnitud positiva + decremento de stock; devolución repone stock
// con DEVOLUCION_DEFECTUOSO y marca cantidadDevuelta.
import { db } from '../src/lib/db'
import { D, d2 } from '../src/lib/money'
import type { Producto } from '@prisma/client'

const TASA_USD = D(440)
const TASA_EUR = D(470)

function aCUP(monto: ReturnType<typeof D>, moneda: string) {
  if (moneda === 'USD') return d2(monto.times(TASA_USD))
  if (moneda === 'EUR') return d2(monto.times(TASA_EUR))
  return d2(monto)
}

async function main() {
  const fuerza = process.argv.includes('--force')
  const yaHay = await db.venta.count()
  if (yaHay > 0 && !fuerza) {
    console.log(`Ya hay ${yaHay} ventas (use --force para sembrar igual). Nada que hacer.`)
    return
  }

  const republica = await db.taller.findFirstOrThrow({ where: { nombre: { contains: 'República' } } })
  const caridad = await db.taller.findFirstOrThrow({ where: { nombre: { contains: 'Caridad' } } })
  const vendedor = await db.usuario.findFirstOrThrow({ where: { username: 'VendedorRepublica' } })
  const vendedorCaridad = await db.usuario.findFirstOrThrow({ where: { username: 'VendedorLaCaridad' } })
  const operarios = await db.operario.findMany({ take: 3 })
  const productosRep = await db.producto.findMany({
    where: { tallerId: republica.id, tipo: 'VENTA', activo: true, cantidad: { gte: 5 } },
    take: 8,
    orderBy: { codigoInterno: 'asc' },
  })
  if (productosRep.length < 4) throw new Error('Muy pocos productos en República para sembrar')

  // --- Productos especiales para RENTABILIDAD y STOCK_MUERTO ---
  const especies = [
    {
      tallerId: republica.id, codigoInterno: 'F3-PERD', codigoBarras: 'F3-PERD', categoria: 'Pruebas F3',
      nombre: 'Producto a pérdida (prueba F3)', tipo: 'VENTA', cantidad: 3, costo: D(500),
      precio: D(400), monedaPrecio: 'CUP',
    },
    {
      tallerId: republica.id, codigoInterno: 'F3-SINC', codigoBarras: 'F3-SINC', categoria: 'Pruebas F3',
      nombre: 'Producto sin costo (prueba F3)', tipo: 'VENTA', cantidad: 4, costo: D(0),
      precio: D(1500), monedaPrecio: 'CUP',
    },
  ]
  const especiales: Producto[] = []
  for (const e of especies) {
    const p = await db.producto.upsert({
      where: { tallerId_codigoInterno: { tallerId: e.tallerId, codigoInterno: e.codigoInterno } },
      create: { ...e, unidad: 'u' },
      update: {},
    })
    especiales.push(p)
    await db.movimientoInventario.create({
      data: {
        productoId: p.id, tipo: 'ENTRADA', cantidad: e.cantidad, costoUnitario: e.costo,
        usuarioId: vendedor.id, nota: 'Carga inicial (prueba F3)',
        fecha: new Date('2026-12-01T10:00:00-05:00'),
      },
    })
  }

  // --- Stock muerto: 3 productos con entrada del 15/08/2026 (más de 60 días) ---
  for (let i = 1; i <= 3; i++) {
    const p = await db.producto.upsert({
      where: {
        tallerId_codigoInterno: {
          tallerId: i === 3 ? caridad.id : republica.id,
          codigoInterno: `F3-MUERTO-${i}`,
        },
      },
      create: {
        tallerId: i === 3 ? caridad.id : republica.id, codigoInterno: `F3-MUERTO-${i}`,
        codigoBarras: `F3-MUERTO-${i}`, categoria: 'Fundas viejas',
        nombre: `Fundas iPhone 1${i} (muerto, prueba F3)`, tipo: 'VENTA', cantidad: 6 + i * 2,
        costo: D(120 * i), precio: D(200 * i), monedaPrecio: 'CUP', unidad: 'u',
      },
      update: {},
    })
    await db.movimientoInventario.create({
      data: {
        productoId: p.id, tipo: 'ENTRADA', cantidad: 6 + i * 2, costoUnitario: D(120 * i),
        usuarioId: vendedor.id, nota: 'Entrada antigua (prueba F3)',
        fecha: new Date('2026-08-15T09:00:00-04:00'),
      },
    })
  }

  // --- Producto en La Caridad para la comparativa entre talleres ---
  const pCaridad = await db.producto.upsert({
    where: { tallerId_codigoInterno: { tallerId: caridad.id, codigoInterno: 'F3-CAR-1' } },
    create: {
      tallerId: caridad.id, codigoInterno: 'F3-CAR-1', codigoBarras: 'F3-CAR-1',
      categoria: 'Cargadores', nombre: 'Cargador rápido 30W (prueba F3)', tipo: 'VENTA',
      cantidad: 20, costo: D(300), precio: D(500), monedaPrecio: 'CUP', unidad: 'u',
    },
    update: {},
  })
  await db.movimientoInventario.create({
    data: {
      productoId: pCaridad.id, tipo: 'ENTRADA', cantidad: 20, costoUnitario: D(300),
      usuarioId: vendedorCaridad.id, nota: 'Carga inicial (prueba F3)',
      fecha: new Date('2026-11-02T10:00:00-05:00'),
    },
  })

  // --- Cliente recurrente ---
  const cliente = await db.cliente.create({
    data: { nombre: 'Cliente Frecuente F3', telefono: '5555-0001' },
  })

  // --- Ventas (fechas explícitas dentro de nov–dic 2026) ---
  type Linea = { productoId: string; cantidad: number; precio: ReturnType<typeof D>; moneda: string; operarioId?: string }
  interface VentaSemilla {
    codigo: string
    tallerId: string
    vendedorUsuarioId: string
    fecha: string
    lineas: Linea[]
    pagos: Array<{ metodo: string; moneda: string; monto: ReturnType<typeof D> }>
    clienteId?: string
  }
  const ventasSemilla: VentaSemilla[] = [
    {
      codigo: 'V-F3-001', tallerId: republica.id, vendedorUsuarioId: vendedor.id,
      fecha: '2026-11-10T14:20:00-05:00',
      lineas: [
        { productoId: productosRep[0].id, cantidad: 2, precio: D(productosRep[0].precio), moneda: productosRep[0].monedaPrecio },
        { productoId: productosRep[1].id, cantidad: 1, precio: D(productosRep[1].precio), moneda: productosRep[1].monedaPrecio, operarioId: operarios[0]?.id },
      ],
      pagos: [{ metodo: 'EFECTIVO', moneda: 'CUP', monto: D(0) }], // monto se calcula abajo
    },
    {
      codigo: 'V-F3-002', tallerId: republica.id, vendedorUsuarioId: vendedor.id,
      fecha: '2026-11-22T11:05:00-05:00', clienteId: cliente.id,
      lineas: [
        { productoId: productosRep[2].id, cantidad: 3, precio: D(productosRep[2].precio), moneda: productosRep[2].monedaPrecio, operarioId: operarios[1]?.id },
      ],
      pagos: [{ metodo: 'TRANSFERENCIA', moneda: 'CUP', monto: D(0) }],
    },
    {
      codigo: 'V-F3-003', tallerId: republica.id, vendedorUsuarioId: vendedor.id,
      fecha: '2026-12-05T16:45:00-05:00',
      lineas: [
        { productoId: productosRep[3].id, cantidad: 1, precio: D(productosRep[3].precio), moneda: productosRep[3].monedaPrecio },
        { productoId: especiales[0].id, cantidad: 1, precio: D(400), moneda: 'CUP' },
      ],
      pagos: [
        { metodo: 'ZELLE', moneda: 'USD', monto: D(0) },
        { metodo: 'EFECTIVO', moneda: 'CUP', monto: D(0) },
      ],
    },
    {
      codigo: 'V-F3-004', tallerId: republica.id, vendedorUsuarioId: vendedor.id,
      fecha: '2026-12-18T10:30:00-05:00', clienteId: cliente.id,
      lineas: [
        { productoId: productosRep[4].id, cantidad: 2, precio: D(productosRep[4].precio), moneda: productosRep[4].monedaPrecio, operarioId: operarios[2]?.id },
        { productoId: especiales[1].id, cantidad: 1, precio: D(1500), moneda: 'CUP' },
      ],
      pagos: [{ metodo: 'EFECTIVO', moneda: 'CUP', monto: D(0) }],
    },
    {
      codigo: 'V-F3-005', tallerId: caridad.id, vendedorUsuarioId: vendedorCaridad.id,
      fecha: '2026-12-20T15:00:00-05:00',
      lineas: [{ productoId: pCaridad.id, cantidad: 2, precio: D(500), moneda: 'CUP' }],
      pagos: [{ metodo: 'EFECTIVO', moneda: 'CUP', monto: D(0) }],
    },
    {
      codigo: 'V-F3-006', tallerId: republica.id, vendedorUsuarioId: vendedor.id,
      fecha: '2026-12-27T17:10:00-05:00',
      lineas: [
        { productoId: productosRep[5].id, cantidad: 1, precio: D(productosRep[5].precio), moneda: productosRep[5].monedaPrecio, operarioId: operarios[0]?.id },
      ],
      pagos: [{ metodo: 'TRANSFERENCIA', moneda: 'CUP', monto: D(0) }],
    },
  ]

  let itemParaGarantia: { ventaItemId: string; operarioId?: string } | null = null
  let itemParaDevolucion: { ventaItemId: string; productoId: string } | null = null
  let nVenta = 0

  for (const vs of ventasSemilla) {
    // Calcula subtotales en CUP y total.
    const items = vs.lineas.map((l) => {
      const precioCUP = aCUP(l.precio, l.moneda)
      return { ...l, precioCUP, subtotalCUP: d2(precioCUP.times(l.cantidad)) }
    })
    const totalCUP = items.reduce((a, i) => a.add(i.subtotalCUP), D(0))

    const venta = await db.venta.create({
      data: {
        codigo: vs.codigo, tallerId: vs.tallerId, clienteId: vs.clienteId ?? null,
        vendedorUsuarioId: vs.vendedorUsuarioId, estado: 'COMPLETADA',
        fecha: new Date(vs.fecha), totalCUP, tasaUSDSnapshot: TASA_USD, tasaEURSnapshot: TASA_EUR,
        ventaMostrador: true,
      },
    })

    for (const it of items) {
      const vi = await db.ventaItem.create({
        data: {
          ventaId: venta.id, productoId: it.productoId, cantidad: it.cantidad,
          precioUnitario: it.precio, monedaPrecio: it.moneda, precioUnitarioCUP: it.precioCUP,
          subtotalCUP: it.subtotalCUP, operarioId: it.operarioId ?? null,
          garantiaDiasSnapshot: 30,
        },
      })
      await db.movimientoInventario.create({
        data: {
          productoId: it.productoId, tipo: 'VENTA', cantidad: it.cantidad,
          costoUnitario: D(0), usuarioId: vs.vendedorUsuarioId, ventaId: venta.id,
          nota: `Venta ${vs.codigo}`, fecha: new Date(vs.fecha),
        },
      })
      await db.producto.update({ where: { id: it.productoId }, data: { cantidad: { decrement: it.cantidad } } })
      if (nVenta === 1 && !itemParaGarantia) itemParaGarantia = { ventaItemId: vi.id, operarioId: it.operarioId }
      if (nVenta === 3 && !itemParaDevolucion) itemParaDevolucion = { ventaItemId: vi.id, productoId: it.productoId }
    }

    // Pagos: primero cubre en la moneda del pago (aprox. la mitad), el resto en CUP.
    let restante = totalCUP
    for (const [i, p] of vs.pagos.entries()) {
      const esUltimo = i === vs.pagos.length - 1
      let montoCUP = esUltimo ? restante : d2(totalCUP.div(vs.pagos.length))
      if (montoCUP.greaterThan(restante)) montoCUP = restante
      const tasa = p.moneda === 'USD' ? TASA_USD : p.moneda === 'EUR' ? TASA_EUR : D(1)
      const monto = p.moneda === 'CUP' ? montoCUP : d2(montoCUP.div(tasa))
      await db.pagoVenta.create({
        data: {
          ventaId: venta.id, metodo: p.metodo, moneda: p.moneda, monto,
          tasaAplicada: tasa, montoCUP,
        },
      })
      restante = restante.minus(montoCUP)
    }
    nVenta += 1
  }

  // --- Devolución parcial de la venta V-F3-004 (1 u del primer ítem) ---
  if (itemParaDevolucion) {
    const vi = await db.ventaItem.findUniqueOrThrow({ where: { id: itemParaDevolucion.ventaItemId } })
    const cantidad = 1
    const devolucion = await db.devolucion.create({
      data: {
        ventaId: vi.ventaId, usuarioId: vendedor.id, fecha: new Date('2026-12-21T12:00:00-05:00'),
        motivo: 'Producto defectuoso (prueba F3)', totalCUP: vi.subtotalCUP, codigo: 'D-F3-001',
      },
    })
    await db.devolucionItem.create({
      data: {
        devolucionId: devolucion.id, ventaItemId: vi.id, cantidad,
        motivo: 'Defectuoso', destino: 'DEFECTUOSO',
      },
    })
    await db.movimientoInventario.create({
      data: {
        productoId: vi.productoId, tipo: 'DEVOLUCION_DEFECTUOSO', cantidad,
        costoUnitario: D(0), usuarioId: vendedor.id, devolucionId: devolucion.id,
        nota: 'Devolución D-F3-001', fecha: new Date('2026-12-21T12:00:00-05:00'),
      },
    })
    await db.ventaItem.update({ where: { id: vi.id }, data: { cantidadDevuelta: { increment: cantidad } } })
    await db.producto.update({ where: { id: vi.productoId }, data: { cantidad: { increment: cantidad } } })
    await db.venta.update({ where: { id: vi.ventaId }, data: { estado: 'DEVUELTA_PARCIAL' } })
  }

  // --- Garantías: REPARACION (item con operario) y REEMPLAZO ---
  if (itemParaGarantia) {
    await db.garantia.create({
      data: {
        ventaItemId: itemParaGarantia.ventaItemId, fechaReclamo: new Date('2026-12-12T09:30:00-05:00'),
        descripcion: 'Pantalla con puntos muertos (prueba F3)', tipo: 'REPARACION',
      },
    })
  }
  const itemReemplazo = await db.ventaItem.findFirst({
    where: { venta: { codigo: 'V-F3-006' } },
  })
  if (itemReemplazo) {
    await db.garantia.create({
      data: {
        ventaItemId: itemReemplazo.id, fechaReclamo: new Date('2026-12-29T10:00:00-05:00'),
        descripcion: 'Cargador no funciona (prueba F3)', tipo: 'REEMPLAZO',
      },
    })
  }

  const resumen = await db.$transaction(async (tx) => ({
    ventas: await tx.venta.count(),
    items: await tx.ventaItem.count(),
    pagos: await tx.pagoVenta.count(),
    garantias: await tx.garantia.count(),
    devoluciones: await tx.devolucion.count(),
  }))
  console.log('Datos F3 sembrados:', resumen)
  await db.$disconnect()
}

main().catch((e) => {
  console.error('FALLO:', e)
  process.exit(1)
})
