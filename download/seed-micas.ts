import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

// Recuento físico de micas y protectores de cámara — Te Reparo República (2026-11-14).
// Ejecutar con: bun run db:seed-micas
//
// Qué hace (por cada línea del recuento, buscando por taller + categoría + nombre):
//  · Producto EXISTENTE → ajusta el stock al valor contado con un movimiento
//    AJUSTE (cantidad con signo, igual que hace la app). Si ya coincide, no toca nada.
//  · Producto NUEVO → lo crea con código correlativo REP-XXXXXX (continúa después
//    del mayor existente) y registra el movimiento ENTRADA de la carga inicial.
// Re-ejecutable: no duplica productos ni repite ajustes.
//
// Convenciones copiadas del inventario actual (prisma/productos-republica.json):
// costo=0, precio=0, monedaPrecio=USD, unidad=u, stockMinimo=5, pagoOperario
// FIJO/0, garantiaDias=0, tipo=VENTA. Los precios/costos se actualizan desde la app.
//
// Notas del recuento (decisiones tomadas al transcribir la lista):
//  · "Redmi note 14" venía dos veces (9 y 35) → un solo producto con 44.
//  · "Sam s24 ultra 9" → es la MICA GLASS S24 ULTRA ANTIESPIA (única S24 Ultra del inventario).
//  · "Sam a22/12 4" → MICA GLASS SAMSUNG A22 (la mica sirve para A22 y A12).
//  · "Sam a 16/17/27 23" → MICA GLASS SAMSUNG A16/A17/A26 (el 27 se tomó como 26).
//  · "Sam s24 fe" venía SIN cantidad → no se toca (queda con su stock actual).
//  · "IP 15 pro Max 11" (línea final) → mica de CÁMARA: completa la serie de micas
//    de cámara iPhone (la pantalla del 15 Pro Max ya está cubierta por su propia línea).
//  · "Huawei X7b" → HONOR X7B (el modelo real es de Honor).

const M = 'MICAS'
const C = 'CRISTAL DE CAMARA'

// [categoría, nombre exacto del producto, unidades contadas]
// (exportada para que scripts de verificación la reutilicen sin ejecutar el seed)
export const RECuento: Array<[string, string, number]> = [
  // ---------- Tableta ----------
  [M, 'MICA GLASS SAMSUNG TAB A9 PLUS/A11 PLUS', 9],

  // ---------- Micas de cámara (iPhone) ----------
  [M, 'MICA DE CAMARA IPHONE 11 PRO', 9],
  [M, 'MICA DE CAMARA IPHONE 11 PRO MAX', 22],
  [M, 'MICA DE CAMARA IPHONE 12', 26],
  [M, 'MICA DE CAMARA IPHONE 12 PRO MAX', 3],
  [M, 'MICA DE CAMARA IPHONE 13', 12],
  [M, 'MICA DE CAMARA IPHONE 13 PRO MAX', 2],
  [M, 'MICA DE CAMARA 14 PRO /14 PRO MAX', 11],
  [M, 'MICA DE CAMARA IPHONE 15', 11],
  [M, 'MICA DE CAMARA IPHONE 15 PRO', 6],
  [M, 'MICA DE CAMARA IPHONE 15 PLUS', 2],
  [M, 'MICA DE CAMARA IPHONE 16 PRO MAX', 2],
  [M, 'MICA DE CAMARA IPHONE 15 PRO MAX', 11],

  // ---------- Micas de cámara (Samsung / Redmi) ----------
  [M, 'MICA DE CAMARA A25', 7],
  [M, 'MICA DE CAMARA S22 ULTRA', 15],
  [M, 'MICA DE CAMARA S24 ULTRA', 8],
  [M, 'MICA DE CAMARA A3', 6],
  [M, 'MICA DE CAMARA NOTE 10S', 4],

  // ---------- Micas de pantalla Samsung (ya existían: ajuste) ----------
  [M, 'MICA GLASS SAMSUNG A04/A04S', 3],
  [M, 'MICA GLASS SAMSUNG A16/A17/A26', 23],
  [M, 'MICA GLASS SAMSUNG A27/A37/A36/A56/S24 FE', 8], // sin cantidad en el recuento → se mantiene
  [M, 'MICA GLASS SAMSUNG A35/A55', 12],
  [M, 'MICA GLASS SAMSUNG A05/A06', 28],
  [M, 'MICA GLASS SAMSUNG S24 ULTRA ANTIESPIA', 9],
  [M, 'MICA GLASS SAMSUNG A36', 6],
  [M, 'MICA GLASS A51', 19],
  [M, 'MICA GLASS SAMSUNG S23 FE/A54', 4],
  [M, 'MICA GLASS SAMSUNG S21 FE', 6],
  [M, 'MICA GLASS SAMSUNG A17', 34],
  [M, 'MICA GLASS SAMSUNG A10/A10S/M10', 54],
  [M, 'MICA GLASS SAMSUNG A22', 4],

  // ---------- Micas de pantalla Samsung (nuevas) ----------
  [M, 'MICA GLASS SAMSUNG S25 ULTRA', 5],
  [M, 'MICA GLASS SAMSUNG A14', 2],
  [M, 'MICA GLASS SAMSUNG A06', 38],
  [M, 'MICA GLASS SAMSUNG A07', 2],

  // ---------- Micas de pantalla Motorola ----------
  [M, 'MICA GLASS MOTOROLA G15/G05', 33],
  [M, 'MICA GLASS MOTOROLA G35', 24], // existente: ajuste
  [M, 'MICA GLASS MOTOROLA G8 POWER LITE/E7/E20/E7 PLUS/E7 POWER', 38],
  [M, 'MICA GLASS MOTOROLA G8 POWER LITE/E7 POWER/E7/G9/G9 PLAY/G10/G20/G30/G50', 18],
  [M, 'MICA GLASS MOTOROLA G9 PLAY/G8', 39],
  [M, 'MICA GLASS MOTOROLA G55', 3],
  [M, 'MICA GLASS MOTOROLA G10/G20/G30', 13],
  [M, 'MICA GLASS MOTOROLA G STYLO 2020', 1],
  [M, 'MICA GLASS MOTOROLA G22', 3],
  [M, 'MICA GLASS MOTOROLA G06/G06 POWER', 19],

  // ---------- Micas de pantalla Xiaomi / Redmi ----------
  [M, 'MICA GLASS XIAOMI REDMI NOTE 14', 44], // 9 + 35: venía duplicado en el recuento
  [M, 'MICA GLASS XIAOMI REDMI A5', 7],
  [M, 'MICA GLASS XIAOMI REDMI NOTE 10 PRO', 2],
  [M, 'MICA GLASS XIAOMI REDMI NOTE 10', 38],
  [M, 'MICA GLASS XIAOMI REDMI NOTE 11/11S', 40],
  [M, 'MICA GLASS XIAOMI REDMI NOTE 11 PRO 5G', 2],
  [M, 'MICA GLASS XIAOMI REDMI NOTE 12', 36],
  [M, 'MICA GLASS XIAOMI REDMI NOTE 13 PRO', 20],
  [M, 'MICA GLASS XIAOMI REDMI NOTE 13', 22],
  [M, 'MICA GLASS XIAOMI REDMI 14C/A5', 42],
  [M, 'MICA GLASS XIAOMI REDMI 15C', 11],
  [M, 'MICA GLASS XIAOMI REDMI 10C', 1],

  // ---------- Micas de pantalla Oppo / OnePlus / Honor ----------
  [M, 'MICA GLASS OPPO A53/A54/RENO 12F/13F', 44],
  [M, 'MICA GLASS OPPO A40/A60', 10],
  [M, 'MICA GLASS OPPO A57/SAMSUNG A12 4G/A13 4G', 2], // existente: sin cambio
  [M, 'MICA GLASS ONEPLUS NORD N10 5G', 1],
  [M, 'MICA GLASS HONOR X6C', 4],
  [M, 'MICA GLASS HONOR X7B', 2],

  // ---------- Micas de pantalla iPhone ----------
  [M, 'MICA GLASS IPHONE AIR', 10],
  [M, 'MICA GLASS IPHONE 6/7/8 PLUS', 37],
  [M, 'MICA GLASS IPHONE X/XS', 22],
  [M, 'MICA GLASS IPHONE XS MAX', 5],
  [M, 'MICA GLASS IPHONE 11/XR', 84],
  [M, 'MICA GLASS IPHONE 11 PRO', 58],
  [M, 'MICA GLASS IPHONE 11 PRO MAX', 11],
  [M, 'MICA GLASS IPHONE 12/12 PRO', 66],
  [M, 'MICA GLASS IPHONE 12 PRO MAX', 65],
  [M, 'MICA GLASS IPHONE 13 MINI', 15],
  [M, 'MICA GLASS IPHONE 13/13 PRO', 35],
  [M, 'MICA GLASS IPHONE 13 PRO MAX/14 PLUS', 56],
  [M, 'MICA GLASS IPHONE 14', 15],
  [M, 'MICA GLASS IPHONE 14 PRO', 19],
  [M, 'MICA GLASS IPHONE 14 PRO MAX', 6],
  [M, 'MICA GLASS IPHONE 15/15 PRO/16', 267],
  [M, 'MICA GLASS IPHONE 15 PLUS', 6],
  [M, 'MICA GLASS IPHONE 15 PRO MAX', 5],
  [M, 'MICA GLASS IPHONE 16 PRO/17', 54],
  [M, 'MICA GLASS IPHONE 16 PRO MAX', 42],
  [M, 'MICA GLASS IPHONE 17 PRO', 28],
  [M, 'MICA GLASS IPHONE 17 PRO MAX', 21],
  [M, 'MICA GLASS IPHONE 18 PRO', 30],
  [M, 'MICA GLASS IPHONE 18 PRO MAX', 20],
  [M, 'MICA GLASS VARIADA (SIN CLASIFICAR)', 4],

  // ---------- Hidrogel ----------
  [M, 'MICA HIDROGEL HD NARANJA', 70],
  [M, 'MICA HIDROGEL HD VERDE', 7],
  [M, 'MICA HIDROGEL MATTE LIU TOOL', 36],
  [M, 'MICA HIDROGEL MATTE ANTIESPIA', 55],

  // ---------- Protectores de cámara ----------
  [C, 'SAMSUNG S22 ULTRA', 25], // existente: ajuste
  [C, 'SAMSUNG S24', 20],
  [C, 'SAMSUNG A05', 12],
  [C, 'SAMSUNG A04E', 7],
  [C, 'SAMSUNG S24 PLUS', 11],
]

async function main() {
  const republica = await db.taller.findUnique({ where: { id: 'taller-republica' } })
  if (!republica) {
    throw new Error('No existe el taller "taller-republica". Ejecute antes: bun run db:seed')
  }

  // El código correlativo continúa después del mayor código REP del taller.
  // Soporta ambos formatos (REP-000001 y REP000001) y genera los códigos
  // nuevos con el mismo formato del mayor existente.
  const codigos = await db.producto.findMany({
    where: { tallerId: republica.id, codigoInterno: { startsWith: 'REP' } },
    select: { codigoInterno: true },
  })
  let max = 0
  let conGuion = true
  for (const c of codigos) {
    const n = parseInt(c.codigoInterno.replace(/\D+/g, ''), 10) || 0
    if (n > max) {
      max = n
      conGuion = c.codigoInterno.includes('-')
    }
  }

  let creados = 0
  let ajustados = 0
  let iguales = 0

  for (const [categoria, nombre, contado] of RECuento) {
    const previos = await db.producto.findMany({
      where: { tallerId: republica.id, categoria, nombre },
    })
    if (previos.length > 1) {
      throw new Error(`"${nombre}" aparece ${previos.length} veces en ${categoria}: consolide el inventario primero`)
    }

    const previo = previos[0]
    if (!previo) {
      max += 1
      const codigo = `${conGuion ? 'REP-' : 'REP'}${String(max).padStart(6, '0')}`
      const producto = await db.producto.create({
        data: {
          tallerId: republica.id,
          codigoInterno: codigo,
          codigoBarras: codigo,
          categoria,
          nombre,
          tipo: 'VENTA',
          cantidad: contado,
          costo: 0,
          unidad: 'u',
          stockMinimo: 5,
          precio: 0,
          monedaPrecio: 'USD',
          pagoOperarioTipo: 'FIJO',
          pagoOperarioValor: 0,
          garantiaDias: 0,
          activo: true,
        },
      })
      if (contado > 0) {
        await db.movimientoInventario.create({
          data: {
            productoId: producto.id,
            tipo: 'ENTRADA',
            cantidad: contado,
            costoUnitario: 0,
            nota: 'Carga inicial — recuento de micas 2026-11-14',
          },
        })
      }
      creados++
      console.log(`+ ${codigo}  ${nombre}  (${contado})`)
    } else {
      const delta = contado - previo.cantidad
      if (delta === 0) {
        iguales++
        continue
      }
      await db.producto.update({ where: { id: previo.id }, data: { cantidad: contado } })
      await db.movimientoInventario.create({
        data: {
          productoId: previo.id,
          tipo: 'AJUSTE',
          cantidad: delta, // AJUSTE con signo: negativo = salida
          nota: `Recuento físico de micas 2026-11-14 (${previo.cantidad} → ${contado})`,
        },
      })
      ajustados++
      console.log(`~ ${previo.codigoInterno}  ${nombre}  ${previo.cantidad} → ${contado} (${delta > 0 ? '+' : ''}${delta})`)
    }
  }

  console.log(`\nResumen del recuento en ${republica.nombre}:`)
  console.log(`  ${creados} productos creados · ${ajustados} ajustados · ${iguales} ya coincidían (de ${RECuento.length} líneas)`)
}

// Solo se ejecuta al invocarlo directamente (bun prisma/seed-micas.ts),
// no cuando otro script importa RECuento.
if (import.meta.main) {
  main()
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
    .finally(() => db.$disconnect())
}
