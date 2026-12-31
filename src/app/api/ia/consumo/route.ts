// /api/ia/consumo — contadores del período (F6, plan §5.6 y §11): tokens y
// llamadas totales y POR FUNCIONALIDAD (chat / reportes / importaciones /
// auditoría / preguntas libres), más el estado de los límites por hora.
// Solo ADMIN. Todo se calcula de lo ya persistido (veracidad primero):
//  · Chat        → AiMensaje (tipoTarjeta null) con tokens.
//  · Reportes    → AiInforme tipo PLANTILLA.
//  · Preguntas   → AiMensaje tipoTarjeta 'PREGUNTA' (tokens de ambas
//                  llamadas: generar SQL + redactar).
//  · Importación → ImportacionLote: 1 llamada de análisis + 1 por chunk
//                  (chunksHechos); los tokens por chunk no se persisten.
//  · Auditoría   → AuditLog AUDITORIA_IA con fase 'analizar' (1 llamada
//                  opcional por análisis; tokens del despues).
import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { route, requireAuth } from '@/lib/http'
import { estadoLlamadasIa, puedeImportar } from '@/lib/ia/rate-limit-ia'

const DIAS = 30
const MAX_LLAMADAS_GENERAL = 30
const MAX_LLAMADAS_IMPORTACION = 300

interface FilaFuncionalidad {
  clave: string
  etiqueta: string
  unidad: string
  cantidad: number
  tokensIn: number | null
  tokensOut: number | null
  nota?: string
}

export const GET = route(async (req: NextRequest) => {
  const usuario = await requireAuth(req, ['ADMIN'])
  const desde = new Date(Date.now() - DIAS * 24 * 60 * 60 * 1000)

  const [mensajesChat, informesPlantilla, mensajesPregunta, lotes, logsAuditoria] = await Promise.all([
    db.aiMensaje.aggregate({
      _count: { _all: true },
      _sum: { tokensIn: true, tokensOut: true },
      where: { rol: 'ASSISTANT', tipoTarjeta: null, createdAt: { gte: desde }, tokensIn: { not: null } },
    }),
    db.aiInforme.aggregate({
      _count: { _all: true },
      _sum: { tokensIn: true, tokensOut: true },
      where: { tipo: 'PLANTILLA', createdAt: { gte: desde } },
    }),
    db.aiMensaje.aggregate({
      _count: { _all: true },
      _sum: { tokensIn: true, tokensOut: true },
      where: { tipoTarjeta: 'PREGUNTA', createdAt: { gte: desde } },
    }),
    db.importacionLote.findMany({
      where: { createdAt: { gte: desde } },
      select: { chunksHechos: true },
    }),
    db.auditLog.findMany({
      where: { accion: 'AUDITORIA_IA', fecha: { gte: desde } },
      select: { datosDespues: true },
    }),
  ])

  // Auditoría: solo los análisis (fase 'analizar' en el despues del log).
  let auditorias = 0
  let tokensAudIn = 0
  let tokensAudOut = 0
  for (const log of logsAuditoria) {
    try {
      const despues = JSON.parse(log.datosDespues ?? '{}') as { fase?: string; tokensIn?: number; tokensOut?: number }
      if (despues.fase === 'analizar') {
        auditorias += 1
        tokensAudIn += despues.tokensIn ?? 0
        tokensAudOut += despues.tokensOut ?? 0
      }
    } catch {
      /* log sin JSON válido: se ignora */
    }
  }

  const llamadasImportacion = lotes.length + lotes.reduce((acc, l) => acc + l.chunksHechos, 0)

  const porFuncionalidad: FilaFuncionalidad[] = [
    {
      clave: 'CHAT',
      etiqueta: 'Chat del asistente',
      unidad: 'respuestas',
      cantidad: mensajesChat._count._all,
      tokensIn: mensajesChat._sum.tokensIn ?? 0,
      tokensOut: mensajesChat._sum.tokensOut ?? 0,
    },
    {
      clave: 'REPORTES',
      etiqueta: 'Reportes (plantillas)',
      unidad: 'informes',
      cantidad: informesPlantilla._count._all,
      tokensIn: informesPlantilla._sum.tokensIn ?? 0,
      tokensOut: informesPlantilla._sum.tokensOut ?? 0,
    },
    {
      clave: 'PREGUNTAS',
      etiqueta: 'Preguntas libres',
      unidad: 'preguntas',
      cantidad: mensajesPregunta._count._all,
      tokensIn: mensajesPregunta._sum.tokensIn ?? 0,
      tokensOut: mensajesPregunta._sum.tokensOut ?? 0,
      nota: 'cada pregunta son ~2 llamadas (generar la consulta + redactar)',
    },
    {
      clave: 'IMPORTACIONES',
      etiqueta: 'Importaciones',
      unidad: 'llamadas',
      cantidad: llamadasImportacion,
      tokensIn: null,
      tokensOut: null,
      nota: '1 análisis de estructura + 1 por bloque de 50 filas; los tokens por bloque no se registran',
    },
    {
      clave: 'AUDITORIA',
      etiqueta: 'Auditoría de inventario',
      unidad: 'análisis',
      cantidad: auditorias,
      tokensIn: tokensAudIn || null,
      tokensOut: tokensAudOut || null,
      nota: 'las reglas exactas son gratis; solo el afinado con IA consume',
    },
  ]

  const totales = {
    cantidad: porFuncionalidad.reduce((a, f) => a + f.cantidad, 0),
    tokensIn: porFuncionalidad.reduce((a, f) => a + (f.tokensIn ?? 0), 0),
    tokensOut: porFuncionalidad.reduce((a, f) => a + (f.tokensOut ?? 0), 0),
  }

  const estadoGeneral = estadoLlamadasIa(usuario.id)
  const importacion = puedeImportar(usuario.id, 0)

  return NextResponse.json({
    periodo: { dias: DIAS, desde: desde.toISOString(), hasta: new Date().toISOString() },
    porFuncionalidad,
    totales,
    limites: {
      general: { ...estadoGeneral, max: MAX_LLAMADAS_GENERAL, ventana: 'hora' },
      importacion: { usadas: MAX_LLAMADAS_IMPORTACION - importacion.restantes, max: MAX_LLAMADAS_IMPORTACION, ventana: 'hora' },
    },
  })
})
