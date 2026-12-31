'use client'
// Tarjeta PREGUNTA del chat IA (F6, plan §6 Fase 2): la pregunta libre
// texto→SQL. Estados de la tarjeta (payload del AiMensaje):
//  · LISTA      — formulario: la pregunta (editable), interruptor «incluir
//                 todos los talleres» y botón Consultar (decisión #1: el
//                 alcance por defecto es el taller activo).
//  · CONSULTANDO— la IA genera el SQL, el validador lo revisa y se ejecuta
//                 con el rol de solo lectura; luego redacta en streaming.
//  · RESPONDIDA / PARCIAL / FALLO — resultado persistido; al reabrir la
//                 conversación se restauran SQL, tabla y respuesta.
//
// Transparencia (plan §10): el SQL ejecutado siempre es visible (detalles
// plegables), igual que la vía de ejecución (rol de solo lectura o
// validador) y la duración.
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { AlertTriangle, Database, Download, Loader2, Printer, Search, Terminal } from 'lucide-react'
import { InformeMarkdown } from './ia-markdown'

export interface PayloadPregunta {
  // 'LISTA' | 'CONSULTANDO' | 'RESPONDIDA' | 'PARCIAL' | 'FALLO' (string
  // laxo, mismo patrón que las tarjetas IMPORTAR/AUDITORIA)
  estado?: string
  parametros?: Record<string, string> // del enrutador (pregunta, todosTalleres)
  pregunta?: string
  sql?: string
  columnas?: string[]
  filas?: Array<Record<string, string | number | null>>
  totalFilas?: number
  duracionMs?: number
  via?: 'ROL_LECTURA' | 'FALLBACK_VALIDADOR'
  informeId?: string
  error?: string
}

interface MensajeTarjeta {
  id?: string
  contenido: string
  payload?: PayloadPregunta | null
}

export function TarjetaPregunta({
  mensaje,
  tallerId,
  conversacionId,
  onImprimir,
  onFin,
}: {
  mensaje: MensajeTarjeta
  tallerId?: string
  conversacionId: string | null
  onImprimir: (titulo: string, contenido: string) => void
  /** Aviso al chat para refrescar historial/estado de llamadas. */
  onFin?: (estadoLlamadas?: { usadas: number; restantes: number }) => void
}) {
  const inicial = mensaje.payload ?? {}
  const [estado, setEstado] = useState<string>(inicial.estado ?? 'LISTA')
  const [pregunta, setPregunta] = useState(inicial.pregunta ?? inicial.parametros?.pregunta ?? '')
  const [todosTalleres, setTodosTalleres] = useState(inicial.parametros?.todosTalleres === 'true')
  const [sql, setSql] = useState(inicial.sql ?? '')
  const [resultado, setResultado] = useState<{
    columnas: string[]
    filas: Array<Record<string, string | number | null>>
    totalFilas: number
    duracionMs: number
    via: PayloadPregunta['via']
  } | null>(
    inicial.columnas
      ? {
          columnas: inicial.columnas,
          filas: inicial.filas ?? [],
          totalFilas: inicial.totalFilas ?? 0,
          duracionMs: inicial.duracionMs ?? 0,
          via: inicial.via,
        }
      : null
  )
  const [respuesta, setRespuesta] = useState(mensaje.contenido ?? '')
  const [error, setError] = useState(inicial.error)
  const [consultando, setConsultando] = useState(false)
  const consultaEnCurso = useRef(false)

  // La consulta se dispara al pasar a CONSULTANDO (clic en «Consultar»);
  // las tarjetas restauradas del historial nunca están en ese estado
  // (el servidor persiste RESPONDIDA/PARCIAL/FALLO). El ref evita la doble
  // ejecución del modo estricto de React.
  useEffect(() => {
    if (estado === 'CONSULTANDO' && !consultaEnCurso.current) {
      consultaEnCurso.current = true
      void consultar()
    }
  }, [estado])

  /** POST /api/ia/preguntar con streaming NDJSON (meta → chunks → fin). */
  async function consultar(): Promise<void> {
    if (!pregunta.trim() || pregunta.trim().length < 3) {
      toast.error('Escriba la pregunta primero (mínimo 3 caracteres)')
      setEstado('LISTA')
      return
    }
    setConsultando(true)
    setRespuesta('')
    setError(undefined)
    setResultado(null)
    setSql('')
    let huboError = false
    try {
      const res = await fetch('/api/ia/preguntar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pregunta: pregunta.trim(),
          tallerId: tallerId ?? null,
          todosTalleres,
          ...(conversacionId ? { conversacionId } : {}),
        }),
      })
      if (!res.ok || !res.body) {
        const datos = await res.json().catch(() => ({ error: `Error ${res.status}` }))
        throw new Error(datos.error ?? `Error ${res.status}`)
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lineas = buffer.split('\n')
        buffer = lineas.pop() ?? ''
        for (const linea of lineas) {
          if (!linea.trim()) continue
          let ev: {
            tipo: string
            sql?: string
            columnas?: string[]
            filas?: Array<Record<string, string | number | null>>
            totalFilas?: number
            duracionMs?: number
            via?: PayloadPregunta['via']
            texto?: string
            mensaje?: string
            estadoLlamadas?: { usadas: number; restantes: number }
          }
          try {
            ev = JSON.parse(linea)
          } catch {
            continue
          }
          if (ev.tipo === 'meta') {
            setSql(ev.sql ?? '')
            setResultado({
              columnas: ev.columnas ?? [],
              filas: ev.filas ?? [],
              totalFilas: ev.totalFilas ?? 0,
              duracionMs: ev.duracionMs ?? 0,
              via: ev.via,
            })
          } else if (ev.tipo === 'chunk' && ev.texto) {
            setRespuesta((r) => r + ev.texto)
          } else if (ev.tipo === 'error') {
            huboError = true
            setError(ev.mensaje ?? 'La consulta falló')
            toast.warning(ev.mensaje ?? 'La consulta falló')
          }
        }
      }
    } catch (e) {
      huboError = true
      setError(e instanceof Error ? e.message : 'Error al consultar')
      toast.error(e instanceof Error ? e.message : 'Error al consultar')
    } finally {
      setConsultando(false)
      setEstado((prev) => (prev === 'CONSULTANDO' ? (huboError ? 'FALLO' : 'RESPONDIDA') : prev))
      onFin?.()
    }
  }

  const ocupado = consultando || estado === 'CONSULTANDO'

  // ------------------------------------------------------------
  // Formulario inicial
  // ------------------------------------------------------------
  if (estado === 'LISTA') {
    return (
      <div className="space-y-3 w-full">
        <p className="font-semibold flex items-center gap-1.5">
          <span aria-hidden>❓</span> Pregunta libre
        </p>
        <p className="text-xs text-muted-foreground">
          Pregúntele lo que quiera a los datos del negocio. La IA arma una consulta de solo
          lectura, un validador estricto la revisa y la respuesta se escribe con las cifras
          exactas de la base de datos.
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="pr-pregunta" className="text-xs">Su pregunta</Label>
          <Input
            id="pr-pregunta"
            value={pregunta}
            onChange={(e) => setPregunta(e.target.value)}
            placeholder="¿Qué producto se vendió más la semana pasada?"
            maxLength={500}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && pregunta.trim().length >= 3) {
                e.preventDefault()
                setEstado('CONSULTANDO')
              }
            }}
          />
        </div>
        <div className="flex items-center justify-between rounded-lg border bg-background/60 px-3 py-2">
          <div>
            <Label htmlFor="pr-todos" className="text-xs font-normal cursor-pointer">
              Incluir todos los talleres
            </Label>
            <p className="text-[11px] text-muted-foreground">
              {todosTalleres ? 'Consulta el negocio completo.' : 'Solo el taller activo.'}
            </p>
          </div>
          <Switch id="pr-todos" checked={todosTalleres} onCheckedChange={setTodosTalleres} />
        </div>
        <Button
          className="w-full bg-brand-red hover:bg-brand-red-hover"
          disabled={ocupado || pregunta.trim().length < 3}
          onClick={() => setEstado('CONSULTANDO')}
        >
          <Search className="h-4 w-4 mr-2" /> Consultar a los datos
        </Button>
      </div>
    )
  }

  // ------------------------------------------------------------
  // Resultado (consultando o restaurado)
  // ------------------------------------------------------------
  const titulo = pregunta || 'Consulta'
  return (
    <div className="space-y-2 w-full">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="font-semibold flex items-center gap-1.5 text-left">
          <span aria-hidden>❓</span> {titulo}
        </p>
        {ocupado ? (
          <Badge variant="secondary" className="font-normal">
            <Loader2 className="h-3 w-3 mr-1 animate-spin" /> Consultando…
          </Badge>
        ) : estado === 'PARCIAL' ? (
          <Badge variant="destructive" className="font-normal">
            <AlertTriangle className="h-3 w-3 mr-1" /> Parcial
          </Badge>
        ) : estado === 'FALLO' ? (
          <Badge variant="destructive" className="font-normal">Falló</Badge>
        ) : (
          <Badge className="bg-emerald-600 font-normal">Respondida</Badge>
        )}
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}

      {/* Tabla de resultados */}
      {resultado && resultado.columnas.length > 0 && (
        <details className="rounded-lg border bg-background/60">
          <summary className="px-3 py-2 text-xs cursor-pointer select-none flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 shrink-0" />
            {resultado.totalFilas} {resultado.totalFilas === 1 ? 'fila' : 'filas'} · {resultado.duracionMs} ms ·{' '}
            {resultado.via === 'ROL_LECTURA' ? 'rol de solo lectura' : 'validador (sin rol dedicado)'}
          </summary>
          <div className="overflow-x-auto px-2 pb-2">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr>
                  {resultado.columnas.map((c) => (
                    <th key={c} className="border border-border bg-muted/60 px-2 py-1 text-left font-semibold whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {resultado.filas.slice(0, 10).map((f, i) => (
                  <tr key={i}>
                    {resultado.columnas.map((c) => (
                      <td key={c} className="border border-border px-2 py-1 whitespace-nowrap max-w-[220px] truncate">
                        {f[c] === null || f[c] === undefined ? '—' : String(f[c])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {resultado.filas.length > 10 && (
              <p className="text-[10px] text-muted-foreground px-2 pt-1">
                y {resultado.filas.length - 10} más en los resultados completos
              </p>
            )}
          </div>
        </details>
      )}

      {/* SQL ejecutado (transparencia) */}
      {sql && (
        <details className="rounded-lg border bg-background/60">
          <summary className="px-3 py-2 text-xs cursor-pointer select-none flex items-center gap-1.5">
            <Terminal className="h-3.5 w-3.5 shrink-0" /> SQL ejecutado (solo lectura, validado)
          </summary>
          <pre className="px-3 pb-3 text-[10px] leading-relaxed whitespace-pre-wrap break-all font-mono">{sql}</pre>
        </details>
      )}

      {/* Respuesta */}
      {ocupado && !respuesta && (
        <p className="text-muted-foreground text-xs">Generando la consulta y consultando la base de datos…</p>
      )}
      {respuesta && <InformeMarkdown contenido={respuesta} />}

      {/* Exportación (mismos formatos que los informes) */}
      {!ocupado && respuesta && (estado === 'RESPONDIDA' || estado === 'PARCIAL') && (
        <div className="flex gap-1.5 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => descargarMD(titulo, respuesta)} title="Descargar la respuesta en Markdown">
            <Download className="h-3.5 w-3.5 mr-1" /> Descargar .md
          </Button>
          <Button variant="outline" size="sm" onClick={() => onImprimir(titulo, respuesta)} title="Imprimir o guardar como PDF">
            <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir / PDF
          </Button>
        </div>
      )}
    </div>
  )
}

/** Descarga la respuesta como archivo Markdown (misma mecánica de informes). */
function descargarMD(titulo: string, contenido: string): void {
  const slug = titulo
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 60)
  const blob = new Blob([contenido], { type: 'text/markdown;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `respuesta-${slug || 'te-reparo'}.md`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(a.href)
}
