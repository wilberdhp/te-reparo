// /api/ia/importar/[id]/confirmar — etapa 7 del pipeline (§8, solo ADMIN).
//
// POST { conversacionId? } sobre un lote BORRADOR:
//   · NUEVO (y DUPLICADO incluida a propósito) → crear producto; el código
//     interno ausente se autogenera POR RANGO (una sola reserva de secuencia
//     para todo el lote); stock inicial vía movimiento ENTRADA.
//   · ACTUALIZA → SOLO los campos presentes en el origen (los ausentes
//     mantienen su valor); si trae cantidad, ENTRADA que se suma al stock.
//   · Colisión de códigos con el taller (detectada aquí, p. ej. porque el
//     usuario editó un código a mano) → la fila queda ERROR y se omite.
// Al final: lote CONFIRMADO + resumen + auditoría + tarjeta final en el chat.
//
// «Importados 37 nuevos, actualizados 210, omitidos 16.»
import type { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { D } from '@/lib/money'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { siguienteSecuencia, codigoInternoSugerido, numeroTaller } from '@/lib/codigos'
import type { DatosFila } from '@/lib/ia/importar/pipeline'
import { z } from 'zod'

type Ctx = { params: Promise<{ id: string }> }

const bodySchema = z.object({ conversacionId: z.string().optional() })

export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const { id } = await ctx.params
  const cuerpo = bodySchema.parse(await req.json().catch(() => ({})))

  const lote = await db.importacionLote.findUnique({ where: { id } })
  if (!lote) throw new ApiError(404, 'Lote de importación no encontrado')
  await requireTaller(req, usuario, lote.tallerId, { permitirInactivo: true })
  if (lote.estado !== 'BORRADOR') throw new ApiError(400, `El lote está ${lote.estado}: solo se confirman lotes en revisión (BORRADOR)`)

  const filas = await db.importacionFila.findMany({ where: { loteId: lote.id, incluida: true }, orderBy: { numero: 'asc' } })
  if (filas.length === 0) throw new ApiError(400, 'No hay filas incluidas en el lote: marque al menos una en la previsualización')
  const noIncluidas = await db.importacionFila.count({ where: { loteId: lote.id, incluida: false } })

  const notaMov = `Importación masiva (lote ${lote.id.slice(-6).toUpperCase()})`
  let creados = 0
  let actualizados = 0
  let omitidosEnTx = 0

  await db.$transaction(async (tx) => {
    // Catálogo de códigos del taller para detectar colisiones antes del createMany.
    const existentes = await tx.producto.findMany({
      where: { tallerId: lote.tallerId },
      select: { codigoInterno: true, codigoBarras: true, id: true, tipo: true, cantidad: true },
    })
    const ciExistentes = new Set(existentes.map((p) => p.codigoInterno.toUpperCase()))
    const cbExistentes = new Set(existentes.filter((p) => p.codigoBarras).map((p) => p.codigoBarras.toUpperCase()))
    const porId = new Map(existentes.map((p) => [p.id, p]))

    type ACrear = { filaId: string; datos: DatosFila }
    const aCrear: ACrear[] = []
    const aActualizar: Array<{ filaId: string; productoId: string; datos: DatosFila }> = []
    const cbEnLote = new Set<string>()

    // Clasificar + detectar colisiones de códigos (filas editadas a mano).
    for (const fila of filas) {
      const datos = JSON.parse(fila.datosJson) as DatosFila
      if (fila.estado === 'ACTUALIZA' && fila.productoId) {
        if (!porId.has(fila.productoId)) {
          await tx.importacionFila.update({ where: { id: fila.id }, data: { estado: 'ERROR', error: 'El producto emparejado ya no existe', incluida: false } })
          omitidosEnTx++
          continue
        }
        aActualizar.push({ filaId: fila.id, productoId: fila.productoId, datos })
        continue
      }
      // NUEVO o DUPLICADO incluida a propósito → crear
      const ci = (datos.codigoInterno ?? '').trim()
      const cb = (datos.codigoBarras ?? '').trim()
      if (ci && ciExistentes.has(ci.toUpperCase())) {
        await tx.importacionFila.update({ where: { id: fila.id }, data: { estado: 'ERROR', error: `El código interno ${ci} ya existe en el taller`, incluida: false } })
        omitidosEnTx++
        continue
      }
      if (cb && (cbExistentes.has(cb.toUpperCase()) || cbEnLote.has(cb.toUpperCase()))) {
        await tx.importacionFila.update({ where: { id: fila.id }, data: { estado: 'ERROR', error: `El código de barras ${cb} ya existe en el taller`, incluida: false } })
        omitidosEnTx++
        continue
      }
      // sin código de barras: el cb por defecto será el propio ci → si ese
      // ci ya existe como BARRA de otro producto, también colisionaría
      if (!cb && ci && cbExistentes.has(ci.toUpperCase())) {
        await tx.importacionFila.update({ where: { id: fila.id }, data: { estado: 'ERROR', error: `El código ${ci} ya existe como código de barras de otro producto`, incluida: false } })
        omitidosEnTx++
        continue
      }
      if (ci) ciExistentes.add(ci.toUpperCase())
      if (cb) cbEnLote.add(cb.toUpperCase())
      aCrear.push({ filaId: fila.id, datos })
    }

    // Reserva de códigos internos automáticos por RANGO (una sola operación
    // de secuencia para todo el lote, formato T{n}-{seq} del PRD). Los códigos
    // se pregeneran verificando que no colisionen con códigos manuales
    // existentes (el contador normal no sabe de códigos escritos a mano).
    const tNum = numeroTaller(lote.tallerId)
    const faltanCodigo = aCrear.filter((f) => !(f.datos.codigoInterno ?? '').trim()).length
    const ciPorFila = new Map<string, string>() // filaId → código interno asignado
    let seq = 0
    if (faltanCodigo > 0) {
      seq = await siguienteSecuencia(tx, `producto_t${tNum}`)
    }
    const siguienteLibre = (): string => {
      let ci = codigoInternoSugerido(tNum, seq)
      // libre frente a: códigos internos existentes, códigos de barras
      // existentes y lo ya asignado dentro de este lote
      while (ciExistentes.has(ci.toUpperCase()) || cbExistentes.has(ci.toUpperCase()) || cbEnLote.has(ci.toUpperCase())) {
        seq++
        ci = codigoInternoSugerido(tNum, seq)
      }
      seq++
      ciExistentes.add(ci.toUpperCase())
      cbEnLote.add(ci.toUpperCase()) // el cb por defecto será este mismo código
      return ci
    }
    for (const f of aCrear) {
      const ci = (f.datos.codigoInterno ?? '').trim() || siguienteLibre()
      ciPorFila.set(f.filaId, ci)
    }
    if (faltanCodigo > 0 && seq > 0) {
      // el contador queda en el último seq CONSUMIDO (seq ya avanzó de más)
      await tx.ajuste.upsert({
        where: { clave: `seq_producto_t${tNum}` },
        update: { valor: String(seq - 1) },
        create: { clave: `seq_producto_t${tNum}`, valor: String(seq - 1) },
      })
    }

    // Crear productos (createMany por bloques) con cantidad inicial directa;
    // el movimiento ENTRADA equivalente se registra abajo (invariante:
    // stock = suma de movimientos).
    type PendienteMovimiento = { productoId: string; cantidad: number; costo: number }
    const movimientos: PendienteMovimiento[] = []
    for (let i = 0; i < aCrear.length; i += 500) {
      const bloque = aCrear.slice(i, i + 500)
      const data = bloque.map(({ filaId, datos }) => {
        const ci = ciPorFila.get(filaId)!
        const esVenta = (datos.tipo ?? 'VENTA') === 'VENTA'
        const cantidad = esVenta ? Math.max(0, datos.cantidad ?? 0) : 0
        return {
          tallerId: lote.tallerId,
          codigoInterno: ci,
          codigoBarras: (datos.codigoBarras ?? '').trim() || ci,
          categoria: datos.categoria?.trim() || 'Importados',
          nombre: datos.nombre,
          tipo: datos.tipo ?? 'VENTA',
          cantidad,
          costo: D(datos.costo ?? 0),
          unidad: datos.unidad ?? 'u',
          stockMinimo: datos.stockMinimo ?? 0,
          precio: D(datos.precio ?? 0),
          monedaPrecio: datos.moneda ?? 'CUP',
          pagoOperarioTipo: datos.pagoOperarioTipo ?? 'FIJO',
          pagoOperarioValor: D(datos.pagoOperarioValor ?? 0),
          garantiaDias: datos.garantiaDias ?? 0,
          activo: true,
        }
      })
      await tx.producto.createMany({ data })
      creados += bloque.length
    }

    // Movimientos ENTRADA de los creados: recuperar ids por código asignado.
    if (aCrear.length > 0) {
      const cis = [...ciPorFila.values()]
      const creadosDb = await tx.producto.findMany({ where: { tallerId: lote.tallerId, codigoInterno: { in: cis } }, select: { id: true, codigoInterno: true } })
      const porCi = new Map(creadosDb.map((p) => [p.codigoInterno, p]))
      for (const { filaId, datos } of aCrear) {
        const esVenta = (datos.tipo ?? 'VENTA') === 'VENTA'
        const cantidad = esVenta ? Math.max(0, datos.cantidad ?? 0) : 0
        if (cantidad <= 0) continue
        const p = porCi.get(ciPorFila.get(filaId)!)
        if (p) movimientos.push({ productoId: p.id, cantidad, costo: datos.costo ?? 0 })
      }
    }

    // Actualizaciones: SOLO campos presentes; cantidad → ENTRADA que se suma.
    for (const { productoId, datos } of aActualizar) {
      const data: Record<string, unknown> = {}
      const camposEditables = ['nombre', 'categoria', 'tipo', 'unidad', 'precio', 'moneda', 'costo', 'stockMinimo', 'pagoOperarioTipo', 'pagoOperarioValor', 'garantiaDias', 'codigoBarras'] as const
      for (const campo of camposEditables) {
        if (!datos.presentes.includes(campo)) continue
        const v = (datos as unknown as Record<string, unknown>)[campo]
        if (v === null || v === undefined) continue
        const clavePrisma = campo === 'moneda' ? 'monedaPrecio' : campo
        data[clavePrisma] = campo === 'precio' || campo === 'costo' || campo === 'pagoOperarioValor' ? D(v as number) : v
      }
      const producto = porId.get(productoId)!
      const esVenta = (datos.presentes.includes('tipo') ? datos.tipo : producto.tipo) === 'VENTA'
      const cantidad = esVenta && datos.presentes.includes('cantidad') ? Math.max(0, datos.cantidad ?? 0) : 0
      if (cantidad > 0) {
        data.cantidad = { increment: cantidad }
        movimientos.push({ productoId, cantidad, costo: datos.presentes.includes('costo') ? datos.costo ?? 0 : 0 })
      }
      if (Object.keys(data).length > 0) {
        await tx.producto.update({ where: { id: productoId }, data })
        actualizados++
      }
    }

    // Todos los movimientos ENTRADA del lote en un createMany.
    if (movimientos.length > 0) {
      await tx.movimientoInventario.createMany({
        data: movimientos.map((m) => ({
          productoId: m.productoId,
          tipo: 'ENTRADA',
          cantidad: m.cantidad,
          costoUnitario: D(m.costo),
          usuarioId: usuario.id,
          nota: notaMov,
        })),
      })
    }

    await tx.importacionLote.update({
      where: { id: lote.id },
      data: {
        estado: 'CONFIRMADO',
        confirmadoAt: new Date(),
        resumenJson: JSON.stringify({
          total: lote.totalFilas,
          creados,
          actualizados,
          omitidos: noIncluidas + omitidosEnTx,
          errores: await tx.importacionFila.count({ where: { loteId: lote.id, estado: 'ERROR' } }),
        }),
      },
    })
  })

  const resumen = {
    total: lote.totalFilas,
    creados,
    actualizados,
    omitidos: noIncluidas + omitidosEnTx,
  }

  // Tarjeta final en la conversación + auditoría del lote completo.
  const conversacionId = cuerpo.conversacionId ?? lote.conversacionId
  if (conversacionId) {
    await db.aiMensaje.create({
      data: {
        conversacionId,
        rol: 'ASSISTANT',
        contenido: `Importación confirmada: ${creados} producto${creados === 1 ? '' : 's'} nuevo${creados === 1 ? '' : 's'}, ${actualizados} actualizado${actualizados === 1 ? '' : 's'}, ${resumen.omitidos} omitido${resumen.omitidos === 1 ? '' : 's'}.`,
        tipoTarjeta: 'IMPORTAR',
        payloadJson: JSON.stringify({ estado: 'CONFIRMADO', loteId: lote.id, resumen }),
      },
    })
    await db.aiConversacion.update({ where: { id: conversacionId }, data: { updatedAt: new Date() } })
  }
  await registrarLog({
    req,
    usuarioId: usuario.id,
    tallerId: lote.tallerId,
    accion: 'IMPORTAR_IA',
    entidad: 'ImportacionLote',
    entidadId: lote.id,
    resultado: 'OK',
    despues: { fase: 'confirmar', ...resumen },
  })

  return Response.json({ loteId: lote.id, resumen })
})
