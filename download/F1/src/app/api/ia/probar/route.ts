// /api/ia/probar — prueba de conexión con el proveedor (solo ADMIN).
// POST { proveedor?, apiKey?, modelo? }: si no llega key en el body usa la
// guardada; hace una llamada mínima (pocos tokens), mide latencia y
// actualiza ultimaPruebaOk/At en AiConfig si probó la config guardada.
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { z } from 'zod'
import { descifrar } from '@/lib/ia/cifrado'
import { probarConexion, type ProveedorIA } from '@/lib/ia/proveedores'

const bodySchema = z.object({
  proveedor: z.enum(['OPENAI', 'GEMINI', 'ANTHROPIC']).optional(),
  apiKey: z.string().trim().optional(),
  modelo: z.string().min(1).max(120).optional(),
})

export const POST = route(async (req: NextRequest) => {
  const admin = await requireAuth(req, ['ADMIN'])
  const body = bodySchema.parse(await req.json())

  const config = await db.aiConfig.findUnique({ where: { id: 'unico' } })

  // Resolver proveedor/key/modelo: body > config guardada.
  let proveedor: ProveedorIA | undefined = body.proveedor as ProveedorIA | undefined
  let apiKey = body.apiKey ?? ''
  let modelo = body.modelo ?? ''

  if (!apiKey || !proveedor || !modelo) {
    if (!config) throw new ApiError(400, 'Configure y guarde el proveedor antes de probar, o envíe key/modelo en la petición')
    if (!apiKey) {
      try {
        apiKey = descifrar(config.apiKeyCifrada)
      } catch {
        throw new ApiError(503, 'No se pudo descifrar la API Key guardada: reintroduzca la key en el formulario')
      }
    }
    proveedor = proveedor ?? (config.proveedor as ProveedorIA)
    modelo = modelo || config.modeloPrincipal
  }

  const resultado = await probarConexion(proveedor, apiKey, modelo)

  // Si probó exactamente la config guardada, registrar el resultado.
  const esConfigGuardada =
    config && config.proveedor === proveedor && config.modeloPrincipal === modelo && !body.apiKey
  if (esConfigGuardada) {
    await db.aiConfig.update({
      where: { id: 'unico' },
      data: { ultimaPruebaOk: resultado.ok, ultimaPruebaAt: new Date() },
    })
  }

  await registrarLog({
    req,
    usuarioId: admin.id,
    accion: 'PROBAR_CONEXION_IA',
    entidad: 'AiConfig',
    entidadId: 'unico',
    resultado: resultado.ok ? 'OK' : 'DENEGADO',
    despues: { proveedor, modelo, ok: resultado.ok, latenciaMs: resultado.latenciaMs, mensaje: resultado.mensaje },
  })

  return NextResponse.json(resultado)
})
