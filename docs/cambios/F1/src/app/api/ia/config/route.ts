// /api/ia/config — configuración del proveedor de IA (solo ADMIN).
// GET: estado actual SIN la API Key (solo hint "••••1234").
// PUT: guarda proveedor + key (cifrada) + modelo; la key vacía conserva
//      la anterior (para cambiar modelo sin re-escribir el secreto).
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'
import { registrarLog } from '@/lib/audit'
import { aiConfigSchema } from '@/lib/validaciones'
import { cifrar, descifrar, hint, cifradoDisponible } from '@/lib/ia/cifrado'
import { MODELO_DEFAULT, type ProveedorIA } from '@/lib/ia/proveedores'

/** Respuesta pública de la config (nunca incluye la key). */
function vistaPublica(config: {
  proveedor: string
  apiKeyHint: string
  modeloPrincipal: string
  activo: boolean
  ultimaPruebaOk: boolean | null
  ultimaPruebaAt: Date | null
}) {
  return {
    configurada: true,
    proveedor: config.proveedor,
    apiKeyHint: config.apiKeyHint,
    modeloPrincipal: config.modeloPrincipal,
    activo: config.activo,
    ultimaPruebaOk: config.ultimaPruebaOk,
    ultimaPruebaAt: config.ultimaPruebaAt,
    cifradoDisponible: cifradoDisponible(),
  }
}

/** GET /api/ia/config — estado (ADMIN). */
export const GET = route(async (req: NextRequest) => {
  await requireAuth(req, ['ADMIN'])
  const config = await db.aiConfig.findUnique({ where: { id: 'unico' } })
  if (!config) {
    return NextResponse.json({ configurada: false, cifradoDisponible: cifradoDisponible() })
  }
  return NextResponse.json(vistaPublica(config))
})

/** PATCH /api/ia/config — guardar (ADMIN). Auditoría sin la key nunca. */
export const PATCH = route(async (req: NextRequest) => {
  const admin = await requireAuth(req, ['ADMIN'])
  const datos = aiConfigSchema.parse(await req.json())

  const anterior = await db.aiConfig.findUnique({ where: { id: 'unico' } })

  // Key nueva o conservar la anterior (campo vacío = no cambiarla).
  let apiKeyCifrada: string
  let apiKeyHint: string
  if (datos.apiKey && datos.apiKey.length > 0) {
    if (!cifradoDisponible()) {
      throw new ApiError(503, 'El servidor no tiene AI_ENC_KEY configurada: no se puede guardar la API Key cifrada')
    }
    apiKeyCifrada = cifrar(datos.apiKey)
    apiKeyHint = hint(datos.apiKey)
  } else {
    if (!anterior) throw new ApiError(400, 'Debe introducir la API Key la primera vez')
    apiKeyCifrada = anterior.apiKeyCifrada
    apiKeyHint = anterior.apiKeyHint
  }

  const config = await db.aiConfig.upsert({
    where: { id: 'unico' },
    update: {
      proveedor: datos.proveedor,
      apiKeyCifrada,
      apiKeyHint,
      modeloPrincipal: datos.modeloPrincipal,
      ...(datos.activo !== undefined ? { activo: datos.activo } : {}),
      // Cambio de proveedor o key → la prueba anterior ya no vale.
      ultimaPruebaOk: null,
      ultimaPruebaAt: null,
    },
    create: {
      id: 'unico',
      proveedor: datos.proveedor,
      apiKeyCifrada,
      apiKeyHint,
      modeloPrincipal: datos.modeloPrincipal,
      activo: datos.activo ?? true,
    },
  })

  await registrarLog({
    req,
    usuarioId: admin.id,
    accion: 'GUARDAR_CONFIG_IA',
    entidad: 'AiConfig',
    entidadId: 'unico',
    resultado: 'OK',
    antes: anterior
      ? { proveedor: anterior.proveedor, apiKeyHint: anterior.apiKeyHint, modeloPrincipal: anterior.modeloPrincipal, activo: anterior.activo }
      : null,
    despues: { proveedor: config.proveedor, apiKeyHint: config.apiKeyHint, modeloPrincipal: config.modeloPrincipal, activo: config.activo },
  })

  return NextResponse.json(vistaPublica(config))
})

/** Descifra la key guardada (uso interno de las demás routes de IA). */
export async function apiKeyActual(): Promise<{ proveedor: ProveedorIA; apiKey: string; modelo: string }> {
  const config = await db.aiConfig.findUnique({ where: { id: 'unico' } })
  if (!config || !config.activo) throw new ApiError(503, 'El módulo IA no está configurado')
  try {
    return {
      proveedor: config.proveedor as ProveedorIA,
      apiKey: descifrar(config.apiKeyCifrada),
      modelo: config.modeloPrincipal,
    }
  } catch {
    throw new ApiError(503, 'No se pudo descifrar la API Key: ¿cambió AI_ENC_KEY? Reintroduzca la key en Configuración → IA')
  }
}
