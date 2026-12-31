// /api/ia/auditoria/aplicar — «Aplicar seleccionadas» del panel (F5, §7).
//
// POST { tallerId, conversacionId?, correcciones[] } (solo ADMIN):
//  · campos: lista blanca (categoria, unidad, monedaPrecio, codigoBarras,
//    garantiaDias, pagoOperarioValor, costo) validada de nuevo en servidor.
//  · ajuste: movimiento AJUSTE firmado que SÍ toca stock (p. ej. bajar a
//    cero el stock de un servicio).
//  · ajuste + cuadre: movimiento AJUSTE que cuadra el HISTORIAL con el
//    stock actual sin tocar el stock (regla de deriva).
// Todo en UNA transacción + registrarLog por producto (antes/después) +
// mensaje final en la conversación. La IA nunca escribe directo: el ADMIN
// aprobó cada diff en el panel.
import type { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { D } from '@/lib/money'
import { route, ApiError, requireAuth, requireTaller } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { aplicarSchema } from '@/lib/ia/auditoria/reglas'

/** Vista mínima del producto dentro de la transacción (cache por lote). */
interface ProductoTx {
  id: string
  tallerId: string
  codigoInterno: string
  codigoBarras: string
  categoria: string
  unidad: string
  monedaPrecio: string
  cantidad: number
  costo: number
  garantiaDias: number
  pagoOperarioValor: number
}

const MONEDAS = new Set(['CUP', 'USD', 'EUR'])

export const POST = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const cuerpo = aplicarSchema.parse(await req.json())
  const taller = await requireTaller(req, usuario, cuerpo.tallerId)

  const aplicadas: Array<{ productoId: string; codigo: string; cambios: string[] }> = []
  const errores: Array<{ codigo: string; error: string }> = []

  await db.$transaction(async (tx) => {
    // Cache de productos del lote (todos deben ser del taller auditado).
    const productos = new Map<string, ProductoTx>()
    for (const c of cuerpo.correcciones) {
      if (productos.has(c.productoId)) continue
      const p = await tx.producto.findUnique({ where: { id: c.productoId } })
      if (p) {
        productos.set(p.id, {
          id: p.id,
          tallerId: p.tallerId,
          codigoInterno: p.codigoInterno,
          codigoBarras: p.codigoBarras,
          categoria: p.categoria,
          unidad: p.unidad,
          monedaPrecio: p.monedaPrecio,
          cantidad: p.cantidad,
          costo: Number(p.costo),
          garantiaDias: p.garantiaDias,
          pagoOperarioValor: Number(p.pagoOperarioValor),
        })
      }
    }

    // Códigos de barras existentes del taller (para colisiones).
    const barrasExistentes = new Set(
      (await tx.producto.findMany({ where: { tallerId: taller.id }, select: { codigoBarras: true, id: true } }))
        .filter((p) => p.codigoBarras.trim())
        .map((p) => p.codigoBarras.toUpperCase())
    )

    for (const correccion of cuerpo.correcciones) {
      const p = productos.get(correccion.productoId)
      if (!p || p.tallerId !== taller.id) {
        errores.push({ codigo: correccion.productoId, error: 'El producto no existe o no es de este taller' })
        continue
      }

      const data: Record<string, unknown> = {}
      const cambios: string[] = []
      const antes: Record<string, unknown> = {}

      // --- campos de la lista blanca ---
      if (correccion.campos) {
        for (const [campo, valorBruto] of Object.entries(correccion.campos)) {
          if (campo === 'codigoBarras') {
            const v = String(valorBruto).trim()
            if (!v) {
              errores.push({ codigo: p.codigoInterno, error: 'El código de barras no puede quedar vacío' })
              continue
            }
            if (v.toUpperCase() !== String(p.codigoBarras ?? '').toUpperCase() && barrasExistentes.has(v.toUpperCase())) {
              errores.push({ codigo: p.codigoInterno, error: `El código de barras ${v} ya existe en el taller` })
              continue
            }
            barrasExistentes.add(v.toUpperCase())
            antes[campo] = p.codigoBarras
            data.codigoBarras = v
            cambios.push('código de barras')
          } else if (campo === 'monedaPrecio') {
            const v = String(valorBruto).toUpperCase()
            if (!MONEDAS.has(v)) {
              errores.push({ codigo: p.codigoInterno, error: `Moneda inválida: ${v}` })
              continue
            }
            antes[campo] = p.monedaPrecio
            data.monedaPrecio = v
            cambios.push('moneda')
          } else if (campo === 'categoria') {
            const v = String(valorBruto).trim().slice(0, 60)
            if (!v) {
              errores.push({ codigo: p.codigoInterno, error: 'La categoría no puede quedar vacía' })
              continue
            }
            antes[campo] = p.categoria
            data.categoria = v
            cambios.push('categoría')
          } else if (campo === 'unidad') {
            const v = String(valorBruto).trim().slice(0, 10)
            if (!v) {
              errores.push({ codigo: p.codigoInterno, error: 'La unidad no puede quedar vacía' })
              continue
            }
            antes[campo] = p.unidad
            data.unidad = v
            cambios.push('unidad')
          } else {
            // numéricos: garantiaDias, pagoOperarioValor, costo
            const n = Number(valorBruto)
            if (!Number.isFinite(n) || n < 0) {
              errores.push({ codigo: p.codigoInterno, error: `Valor inválido para ${campo}: ${String(valorBruto)}` })
              continue
            }
            antes[campo] = p[campo]
            data[campo] = campo === 'garantiaDias' ? Math.round(n) : D(n)
            cambios.push(campo === 'garantiaDias' ? 'garantía' : campo === 'costo' ? 'costo' : 'pago al operario')
          }
        }
      }

      // --- movimiento de ajuste ---
      let ajusteAplicado: number | undefined
      let motivoAjuste: string | undefined
      if (typeof correccion.ajuste === 'number' && correccion.ajuste !== 0) {
        const delta = correccion.ajuste
        if (!correccion.cuadre) {
          const nuevo = Number(p.cantidad) + delta
          if (nuevo < 0) {
            errores.push({ codigo: p.codigoInterno, error: `El ajuste (${delta}) dejaría el stock en negativo (${nuevo})` })
            continue
          }
          antes.cantidad = p.cantidad
          data.cantidad = nuevo
          cambios.push('stock')
        } else {
          antes.saldoMovimientos = 'descuadrado'
          cambios.push('cuadre del historial')
        }
        ajusteAplicado = delta
        motivoAjuste = correccion.motivo ?? 'Auditoría IA'
        // el producto en cache refleja el stock nuevo para correcciones siguientes
        p.cantidad = Number(p.cantidad) + (correccion.cuadre ? 0 : delta)
      }

      if (Object.keys(data).length === 0 && ajusteAplicado === undefined) {
        errores.push({ codigo: p.codigoInterno, error: 'Corrección sin cambios aplicables' })
        continue
      }

      if (Object.keys(data).length > 0) {
        await tx.producto.update({ where: { id: p.id }, data })
      }
      if (ajusteAplicado !== undefined) {
        await tx.movimientoInventario.create({
          data: {
            productoId: p.id,
            tipo: 'AJUSTE',
            cantidad: ajusteAplicado,
            costoUnitario: D(Number(p.costo ?? 0)),
            usuarioId: usuario.id,
            nota: motivoAjuste,
          },
        })
      }

      const despues: Record<string, unknown> = { ...data }
      if (correccion.cuadre && ajusteAplicado !== undefined) despues.saldoMovimientos = 'cuadrado con el stock'

      // registrarLog por producto (antes/después), plan §7.
      await registrarLog({
        req,
        usuarioId: usuario.id,
        tallerId: taller.id,
        accion: 'AUDITORIA_IA',
        entidad: 'Producto',
        entidadId: p.id,
        resultado: 'OK',
        antes: { codigo: p.codigoInterno, ...antes },
        despues: { codigo: p.codigoInterno, ...despues, ajuste: ajusteAplicado },
      })

      aplicadas.push({ productoId: p.id, codigo: p.codigoInterno, cambios })
    }
  })

  const productosTocados = new Set(aplicadas.map((a) => a.productoId)).size
  const resumen = {
    correcciones: aplicadas.length,
    productos: productosTocados,
    errores: errores.length,
    detalleErrores: errores.slice(0, 20),
  }

  // Mensaje final en la conversación (si viene de una tarjeta del chat).
  let conversacionId = cuerpo.conversacionId ?? null
  if (conversacionId) {
    const conversacion = await db.aiConversacion.findUnique({ where: { id: conversacionId } })
    if (!conversacion || conversacion.usuarioId !== usuario.id) conversacionId = null
  }
  if (conversacionId) {
    await db.aiMensaje.create({
      data: {
        conversacionId,
        rol: 'ASSISTANT',
        contenido: `Correcciones aplicadas: ${aplicadas.length} en ${productosTocados} producto${productosTocados === 1 ? '' : 's'}${errores.length > 0 ? `, ${errores.length} no se pudieron aplicar` : ''}.`,
        tipoTarjeta: 'AUDITORIA',
        payloadJson: JSON.stringify({ estado: 'APLICADO', resumenAplicado: resumen }),
      },
    })
    await db.aiConversacion.update({ where: { id: conversacionId }, data: { updatedAt: new Date() } })
  }

  await registrarLog({
    req,
    usuarioId: usuario.id,
    tallerId: taller.id,
    accion: 'AUDITORIA_IA',
    entidad: 'Producto',
    entidadId: taller.id,
    resultado: 'OK',
    despues: { fase: 'aplicar', ...resumen },
  })

  return Response.json(resumen)
})
