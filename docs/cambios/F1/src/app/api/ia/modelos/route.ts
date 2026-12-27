// /api/ia/modelos — catálogo de modelos del proveedor (solo ADMIN).
// POST { proveedor, apiKey? }: usa la key del body (para elegir modelo
// ANTES de guardar la config) o la guardada si viene vacía.
// Devuelve { modelos, fuente: 'VIVA' | 'FALLBACK' } — la lista en vivo es
// lo que esa API Key puede usar (decisión #2 del plan).
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, ApiError, requireAuth } from '@/lib/http'
import { z } from 'zod'
import { descifrar } from '@/lib/ia/cifrado'
import { listarModelos, type ProveedorIA } from '@/lib/ia/proveedores'

const bodySchema = z.object({
  proveedor: z.enum(['OPENAI', 'GEMINI', 'ANTHROPIC']),
  apiKey: z.string().trim().optional(),
})

export const POST = route(async (req: NextRequest) => {
  await requireAuth(req, ['ADMIN'])
  const { proveedor, apiKey } = bodySchema.parse(await req.json())

  let key = apiKey ?? ''
  if (!key) {
    const config = await db.aiConfig.findUnique({ where: { id: 'unico' } })
    if (!config || config.proveedor !== proveedor) {
      throw new ApiError(400, 'Introduzca la API Key para ver los modelos disponibles')
    }
    try {
      key = descifrar(config.apiKeyCifrada)
    } catch {
      throw new ApiError(503, 'No se pudo descifrar la API Key guardada: reintroduzcala en el formulario')
    }
  }

  const { modelos, fuente } = await listarModelos(proveedor as ProveedorIA, key)
  return NextResponse.json({ modelos, fuente })
})
