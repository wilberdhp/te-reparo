'use client'
// Módulo «Inteligencia Artificial» (F2+F3, plan docs/PLAN-MODULO-IA.md §4 y §6).
// Chat con el asistente: historial persistido (AiConversacion/AiMensaje),
// chips de acción (📊 Reportes activo en F3; 📥 y 🧹 llegan en F4/F5),
// enrutador de intención y panel lateral con conversaciones e informes.
//
// F3 — acción Reportes:
//  · Tarjeta REPORTE (estado LISTA) → formulario: plantilla (5), período,
//    interruptor «incluir todos los talleres» y botón Generar.
//  · La generación SE EMITE EN STREAMING: /api/ia/reportes responde NDJSON
//    (meta → chunks → fin) y el informe se va escribiendo en la burbuja.
//  · El informe termina guardado (AiInforme): botones Descargar .md e
//    Imprimir/PDF (misma mecánica .solo-impresion de los tickets).
//  · El historial lateral lista también los informes generados.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import {
  AlertTriangle, BrainCircuit, Download, FileText, History, Loader2, Plus, Printer, Send, Trash2, X,
} from 'lucide-react'
import { api } from '@/lib/api-client'
import { useApp } from '@/lib/store'
import { fmtFechaHora } from '@/lib/formato'
import { ACCIONES_UI, PLANTILLAS_UI, plantillaDeTexto, rangoDeTexto, hoyEtiqueta, type PlantillaUI } from './ia-acciones'
import { TarjetaImportar, type PayloadImportar, type ResumenImportacion } from './ia-importar'
import { TarjetaAuditoria, type PayloadAuditoria } from './ia-auditoria'
import { TarjetaPregunta, type PayloadPregunta } from './ia-pregunta'
import { InformeMarkdown } from './ia-markdown'

/** Payload de la tarjeta REPORTE en un AiMensaje. */
interface PayloadReporte {
  estado?: 'LISTA' | 'GENERANDO' | 'GENERADO' | 'PARCIAL' | 'FALLO'
  parametros?: Record<string, string> // del enrutador (plantilla/periodo en texto)
  informeId?: string
  titulo?: string
  plantilla?: string
  desde?: string
  hasta?: string
  todosLosTalleres?: boolean
  pregunta?: string // informes LIBRE (F6): la pregunta que lo originó
}

/** Estado de tarjeta: la unión de los estados de todas las tarjetas
 *  (REPORTE/IMPORTAR/AUDITORIA/PREGUNTA usan ciclos de vida distintos). */
type EstadoTarjeta =
  | NonNullable<PayloadReporte['estado']>
  | NonNullable<PayloadImportar['estado']>
  | NonNullable<PayloadAuditoria['estado']>
  | NonNullable<PayloadPregunta['estado']>

type PayloadTarjeta = Omit<PayloadReporte, 'estado'> &
  Omit<PayloadImportar, 'estado'> &
  Omit<PayloadAuditoria, 'estado'> &
  Omit<PayloadPregunta, 'estado'> & { estado?: EstadoTarjeta }

interface Mensaje {
  id?: string
  rol: 'USER' | 'ASSISTANT'
  contenido: string
  tipoTarjeta?: string | null
  payload?: PayloadTarjeta | null
  accion?: { tipo: string; parametros?: Record<string, string> } | null
  createdAt?: string
}

interface ConversacionResumen {
  id: string
  titulo: string
  updatedAt: string
}

interface InformeResumen {
  id: string
  tipo: 'PLANTILLA' | 'LIBRE'
  plantilla: string
  titulo: string
  pregunta?: string | null
  taller: string
  generadoPor: string
  createdAt: string
}

interface ImportacionResumen {
  id: string
  origen: string
  estado: string
  taller: string
  hechoPor: string
  totalFilas: number
  resumen: ResumenImportacion | null
  createdAt: string
}

export function Ia() {
  const usuario = useApp((s) => s.usuario)
  const tallerActivoId = useApp((s) => s.tallerActivoId)
  const talleres = useApp((s) => s.talleres)
  const tallerActual = talleres.find((t) => t.id === tallerActivoId) ?? talleres[0]

  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [conversacionId, setConversacionId] = useState<string | null>(null)
  const [entrada, setEntrada] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [generandoInforme, setGenerandoInforme] = useState(false)
  const [historial, setHistorial] = useState<ConversacionResumen[]>([])
  const [informes, setInformes] = useState<InformeResumen[]>([])
  const [importaciones, setImportaciones] = useState<ImportacionResumen[]>([])
  const [panelHistorial, setPanelHistorial] = useState(false)
  const [llamadasRestantes, setLlamadasRestantes] = useState<number | null>(null)
  const [informeParaImprimir, setInformeParaImprimir] = useState<{ titulo: string; contenido: string } | null>(null)
  const finRef = useRef<HTMLDivElement>(null)

  const cargarHistorial = useCallback(async () => {
    try {
      const [convs, infs, imps] = await Promise.all([
        api.get<{ conversaciones: ConversacionResumen[] }>('/api/ia/conversaciones'),
        api.get<{ informes: InformeResumen[] }>('/api/ia/reportes'),
        api.get<{ importaciones: ImportacionResumen[] }>('/api/ia/importar'),
      ])
      setHistorial(convs.conversaciones)
      setInformes(infs.informes)
      setImportaciones(imps.importaciones)
    } catch {
      // El historial es accesorio: no interrumpir el chat por esto.
    }
  }, [])

  useEffect(() => {
    void cargarHistorial()
  }, [cargarHistorial])

  // Auto-scroll al último mensaje.
  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [mensajes])

  async function enviar(texto?: string) {
    const mensaje = (texto ?? entrada).trim()
    if (!mensaje || enviando) return
    setEntrada('')
    setEnviando(true)
    setMensajes((m) => [...m, { rol: 'USER', contenido: mensaje }])
    try {
      const res = await api.post<{
        conversacionId: string
        respuesta: Mensaje
        estadoLlamadas?: { usadas: number; restantes: number }
      }>('/api/ia/chat', {
        mensaje,
        ...(conversacionId ? { conversacionId } : {}),
        tallerId: tallerActual?.id ?? null,
      })
      setConversacionId(res.conversacionId)
      setMensajes((m) => [...m, res.respuesta])
      if (res.estadoLlamadas) setLlamadasRestantes(res.estadoLlamadas.restantes)
      void cargarHistorial() // refresca títulos sin bloquear
    } catch (e) {
      // Sin respuesta del servidor: retirar el mensaje optimista y
      // devolverlo al input para reintentar.
      setMensajes((m) => m.filter((x, i) => !(x.rol === 'USER' && i === m.length - 1)))
      toast.error(e instanceof Error ? e.message : 'Error al enviar')
      setEntrada(mensaje)
    } finally {
      setEnviando(false)
    }
  }

  /**
   * Genera un informe: POST /api/ia/reportes con respuesta NDJSON en
   * streaming (meta → chunks → fin). El informe se escribe en vivo dentro
   * de una burbuja nueva y al final queda persistido (AiInforme).
   */
  async function generarInforme(params: {
    plantilla: PlantillaUI
    desde: string
    hasta: string
    todosTalleres: boolean
  }): Promise<void> {
    if (generandoInforme) return
    const idTemp = `tmp-informe-${Date.now()}`
    setGenerandoInforme(true)
    setMensajes((m) => [
      ...m,
      {
        id: idTemp,
        rol: 'ASSISTANT',
        contenido: '',
        tipoTarjeta: 'REPORTE',
        payload: { estado: 'GENERANDO', plantilla: params.plantilla, desde: params.desde, hasta: params.hasta, todosLosTalleres: params.todosTalleres },
      },
    ])
    const actualizar = (cambios: (m: Mensaje) => Mensaje) =>
      setMensajes((ms) => ms.map((x) => (x.id === idTemp ? cambios(x) : x)))
    try {
      const res = await fetch('/api/ia/reportes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plantilla: params.plantilla,
          desde: params.desde,
          hasta: params.hasta,
          todosTalleres: params.todosTalleres,
          tallerId: tallerActual?.id ?? null,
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
      let huboError = false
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
            titulo?: string
            texto?: string
            mensaje?: string
            informeId?: string | null
            tokensIn?: number | null
            tokensOut?: number | null
            estadoLlamadas?: { usadas: number; restantes: number }
          }
          try {
            ev = JSON.parse(linea)
          } catch {
            continue
          }
          if (ev.tipo === 'meta' && ev.titulo) {
            actualizar((m) => ({ ...m, payload: { ...m.payload!, titulo: ev.titulo } }))
          } else if (ev.tipo === 'chunk' && ev.texto) {
            actualizar((m) => ({ ...m, contenido: m.contenido + ev.texto }))
          } else if (ev.tipo === 'error') {
            huboError = true
            toast.warning(ev.mensaje ?? 'La redacción se interrumpió')
          } else if (ev.tipo === 'fin') {
            if (ev.estadoLlamadas) setLlamadasRestantes(ev.estadoLlamadas.restantes)
            actualizar((m) => ({
              ...m,
              id: ev.informeId ?? m.id,
              payload: {
                ...m.payload!,
                estado: ev.informeId ? (huboError ? 'PARCIAL' : 'GENERADO') : 'FALLO',
                informeId: ev.informeId ?? undefined,
              },
            }))
            if (ev.informeId) {
              toast.success(huboError ? 'Informe guardado (parcial por el corte)' : 'Informe generado y guardado')
              void cargarHistorial()
            }
          }
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al generar el informe')
      actualizar((m) => ({
        ...m,
        payload: { ...m.payload!, estado: 'FALLO' },
        contenido: m.contenido || 'No se pudo generar el informe. Verifique la configuración en Configuración → IA (¿proveedor y API Key?) e intente de nuevo.',
      }))
    } finally {
      setGenerandoInforme(false)
    }
  }

  /** Abre una conversación anterior. */
  async function abrirConversacion(id: string) {
    try {
      const res = await api.get<{ conversacion: { id: string; mensajes: Mensaje[] } }>(`/api/ia/conversaciones/${id}`)
      setConversacionId(res.conversacion.id)
      setMensajes(res.conversacion.mensajes)
      setPanelHistorial(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al abrir la conversación')
    }
  }

  /** Abre un informe guardado (vista en el chat; no gasta llamadas de IA). */
  async function abrirInforme(id: string) {
    try {
      const res = await api.get<{
        informe: {
          id: string
          tipo: 'PLANTILLA' | 'LIBRE'
          plantilla: string
          titulo: string
          pregunta?: string | null
          contenidoMd: string
          createdAt: string
        }
      }>(`/api/ia/reportes/${id}`)
      const libre = res.informe.tipo === 'LIBRE'
      setMensajes((m) => [
        ...m,
        {
          id: res.informe.id,
          rol: 'ASSISTANT',
          contenido: res.informe.contenidoMd,
          tipoTarjeta: 'REPORTE',
          payload: {
            estado: 'GENERADO',
            informeId: res.informe.id,
            titulo: res.informe.titulo,
            plantilla: res.informe.plantilla,
            ...(libre ? { pregunta: res.informe.pregunta ?? res.informe.titulo } : {}),
          },
          createdAt: res.informe.createdAt,
        },
      ])
      setPanelHistorial(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al abrir el informe')
    }
  }

  /** Abre una importación del historial como tarjeta del chat. */
  function abrirImportacion(imp: ImportacionResumen) {
    setMensajes((m) => [
      ...m,
      {
        id: `imp-${imp.id}`,
        rol: 'ASSISTANT',
        contenido: '',
        tipoTarjeta: 'IMPORTAR',
        payload: {
          estado: imp.estado === 'BORRADOR' ? 'REVISION' : imp.estado === 'CONFIRMADO' ? 'CONFIRMADO' : 'FALLO',
          loteId: imp.id,
          origen: imp.origen,
          totalFilas: imp.totalFilas,
          resumen: imp.resumen ?? undefined,
        },
        createdAt: imp.createdAt,
      },
    ])
    setPanelHistorial(false)
  }

  async function borrarConversacion(id: string) {
    try {
      await api.del(`/api/ia/conversaciones?id=${id}`)
      if (id === conversacionId) {
        setConversacionId(null)
        setMensajes([])
      }
      void cargarHistorial()
      toast.success('Conversación borrada')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al borrar')
    }
  }

  function nuevaConversacion() {
    setConversacionId(null)
    setMensajes([])
    setPanelHistorial(false)
  }

  const ocupado = enviando || generandoInforme

  return (
    <div className="space-y-3">
      {/* Barra superior: título + estado */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <div className="h-9 w-9 rounded-lg bg-brand-red/10 flex items-center justify-center">
            <BrainCircuit className="h-5 w-5 text-brand-red" />
          </div>
          <div>
            <h1 className="font-bold text-lg leading-tight">Inteligencia Artificial</h1>
            <p className="text-xs text-muted-foreground">
              Asistente del negocio · taller: {tallerActual?.nombre ?? 'todos'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {llamadasRestantes !== null && (
            <Badge variant="secondary" className="font-normal">
              {llamadasRestantes} llamadas restantes esta hora
            </Badge>
          )}
          <Button variant="outline" size="sm" onClick={() => setPanelHistorial(true)}>
            <History className="h-4 w-4 mr-1" /> Historial
          </Button>
          <Button variant="outline" size="sm" onClick={nuevaConversacion}>
            <Plus className="h-4 w-4 mr-1" /> Nueva
          </Button>
        </div>
      </div>

      {/* Conversación */}
      <Card>
        <CardContent className="p-3 sm:p-4">
          <div className="flex flex-col h-[62vh] min-h-[420px]">
            <div className="flex-1 overflow-y-auto space-y-3 pr-1" role="log" aria-label="Conversación con el asistente">
              {mensajes.length === 0 && !ocupado && (
                <div className="h-full flex items-center justify-center">
                  <div className="text-center max-w-md space-y-2 p-4">
                    <BrainCircuit className="h-10 w-10 mx-auto text-muted-foreground/40" />
                    <p className="font-medium">Pregúnteme lo que quiera del negocio</p>
                    <p className="text-sm text-muted-foreground">
                      Puede pedirme un informe («dame el informe de ventas de este mes»), preguntarme
                      algo puntual de los datos («¿qué producto se vendió más la semana pasada?»),
                      o usar los botones de abajo. Cada conversación queda guardada en el historial.
                    </p>
                  </div>
                </div>
              )}
              {mensajes.map((m, i) => (
                <div key={m.id ?? `tmp-${i}`} className={`flex ${m.rol === 'USER' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[92%] sm:max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm ${
                      m.rol === 'USER'
                        ? 'bg-brand-red text-white rounded-br-sm whitespace-pre-wrap'
                        : 'bg-muted rounded-bl-sm'
                    }`}
                  >
                    {m.tipoTarjeta === 'REPORTE' ? (
                      <BurbujaReporte
                        mensaje={m}
                        generando={generandoInforme}
                        onGenerar={generarInforme}
                        onImprimir={(titulo, contenido) => setInformeParaImprimir({ titulo, contenido })}
                      />
                    ) : m.tipoTarjeta === 'IMPORTAR' ? (
                      <TarjetaImportar
                        mensaje={m}
                        tallerId={tallerActual?.id}
                        conversacionId={conversacionId}
                        onRefrescarHistorial={() => void cargarHistorial()}
                      />
                    ) : m.tipoTarjeta === 'AUDITORIA' ? (
                      <TarjetaAuditoria
                        mensaje={m}
                        tallerId={tallerActual?.id}
                        conversacionId={conversacionId}
                        onRefrescarHistorial={() => void cargarHistorial()}
                      />
                    ) : m.tipoTarjeta === 'PREGUNTA' ? (
                      <TarjetaPregunta
                        mensaje={m}
                        tallerId={tallerActual?.id}
                        conversacionId={conversacionId}
                        onImprimir={(titulo, contenido) => setInformeParaImprimir({ titulo, contenido })}
                        onFin={() => void cargarHistorial()}
                      />
                    ) : m.tipoTarjeta ? (
                      <TarjetaAccion tipo={m.tipoTarjeta} payload={m.payload} />
                    ) : (
                      m.contenido
                    )}
                    {m.rol === 'ASSISTANT' && m.createdAt && (
                      <p className="text-[10px] opacity-60 mt-1">{fmtFechaHora(m.createdAt)}</p>
                    )}
                  </div>
                </div>
              ))}
              {enviando && (
                <div className="flex justify-start">
                  <div className="bg-muted rounded-2xl rounded-bl-sm px-4 py-3 flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Pensando…
                  </div>
                </div>
              )}
              <div ref={finRef} />
            </div>

            {/* Chips de acción (§4): se activan por fase */}
            <div className="flex flex-wrap gap-1.5 pt-3">
              {ACCIONES_UI.map((a) => (
                <Button
                  key={a.tipo}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!a.disponible || ocupado}
                  title={a.disponible ? a.descripcion : `${a.descripcion} — llegará en una próxima actualización`}
                  onClick={() => a.disponible && void enviar(a.mensajeDisparo)}
                  className={!a.disponible ? 'opacity-50' : ''}
                >
                  <span aria-hidden>{a.emoji}</span> {a.titulo}
                </Button>
              ))}
            </div>

            {/* Composición */}
            <form
              className="flex gap-2 pt-2"
              onSubmit={(e) => {
                e.preventDefault()
                void enviar()
              }}
            >
              <Textarea
                value={entrada}
                onChange={(e) => setEntrada(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void enviar()
                  }
                }}
                placeholder="Escriba su mensaje… (Enter envía, Shift+Enter salta línea)"
                rows={1}
                className="min-h-[44px] max-h-32 resize-none"
                aria-label="Mensaje para el asistente"
              />
              <Button type="submit" size="icon" disabled={ocupado || !entrada.trim()} className="h-11 w-11 shrink-0 bg-brand-red hover:bg-brand-red-hover" aria-label="Enviar mensaje">
                {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </form>
            {usuario?.rol !== 'ADMIN' && null /* módulo solo ADMIN; guarda de seguridad visual */}
          </div>
        </CardContent>
      </Card>

      {/* Panel lateral: conversaciones + informes generados */}
      <Sheet open={panelHistorial} onOpenChange={setPanelHistorial}>
        <SheetContent side="right" className="w-full sm:max-w-sm overflow-y-auto p-0">
          <SheetHeader className="p-4 border-b">
            <SheetTitle className="text-base flex items-center gap-2">
              <History className="h-4 w-4" /> Conversaciones
            </SheetTitle>
            <button
              onClick={() => setPanelHistorial(false)}
              className="absolute right-4 top-4 rounded-sm opacity-70 hover:opacity-100"
              aria-label="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
          </SheetHeader>
          <div className="p-2 space-y-1">
            {historial.length === 0 && (
              <p className="text-sm text-muted-foreground p-4 text-center">Aún no hay conversaciones guardadas.</p>
            )}
            {historial.map((c) => (
              <div
                key={c.id}
                className={`group flex items-center gap-1 rounded-lg px-2 py-2 text-sm cursor-pointer hover:bg-accent ${
                  c.id === conversacionId ? 'bg-accent' : ''
                }`}
                onClick={() => void abrirConversacion(c.id)}
              >
                <div className="flex-1 min-w-0">
                  <p className="truncate font-medium">{c.titulo}</p>
                  <p className="text-xs text-muted-foreground">{fmtFechaHora(c.updatedAt)}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 opacity-0 group-hover:opacity-100 shrink-0"
                  aria-label={`Borrar conversación ${c.titulo}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    void borrarConversacion(c.id)
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 text-destructive" />
                </Button>
              </div>
            ))}
          </div>
          <Separator />
          <div className="p-2 space-y-1">
            <p className="px-2 pt-1 pb-2 text-sm font-semibold flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-muted-foreground" /> Informes generados
            </p>
            {informes.length === 0 && (
              <p className="text-sm text-muted-foreground px-2 pb-2">
                Todavía no hay informes. Pida «dame el informe de ventas de este mes».
              </p>
            )}
            {informes.map((inf) => (
              <div
                key={inf.id}
                className="rounded-lg px-2 py-2 text-sm cursor-pointer hover:bg-accent"
                onClick={() => void abrirInforme(inf.id)}
              >
                <p className="truncate font-medium flex items-center gap-1.5">
                  {inf.tipo === 'LIBRE' && <span aria-hidden className="text-xs">❓</span>}
                  {inf.titulo}
                </p>
                <p className="text-xs text-muted-foreground">
                  {inf.taller} · {fmtFechaHora(inf.createdAt)}
                </p>
              </div>
            ))}
          </div>
          <Separator />
          <div className="p-2 space-y-1">
            <p className="px-2 pt-1 pb-2 text-sm font-semibold flex items-center gap-1.5">
              <span aria-hidden>📥</span> Importaciones
            </p>
            {importaciones.length === 0 && (
              <p className="text-sm text-muted-foreground px-2 pb-2">
                Todavía no hay cargas. Use el botón 📥 Importar del chat.
              </p>
            )}
            {importaciones.map((imp) => (
              <div
                key={imp.id}
                className="rounded-lg px-2 py-2 text-sm cursor-pointer hover:bg-accent"
                onClick={() => abrirImportacion(imp)}
              >
                <p className="truncate font-medium">
                  {imp.totalFilas} filas · {imp.origen.toLowerCase()}
                </p>
                <p className="text-xs text-muted-foreground">
                  {imp.taller} · {fmtFechaHora(imp.createdAt)}
                </p>
                <Badge
                  variant="secondary"
                  className={`mt-1 font-normal ${
                    imp.estado === 'CONFIRMADO'
                      ? 'bg-emerald-600 text-white'
                      : imp.estado === 'BORRADOR'
                        ? 'bg-sky-600 text-white'
                        : imp.estado === 'DESCARTADO'
                          ? ''
                          : 'bg-destructive text-white'
                  }`}
                >
                  {imp.estado === 'BORRADOR' ? 'EN REVISIÓN' : imp.estado}
                </Badge>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>

      {/* Vista previa de impresión del informe (misma mecánica .solo-impresion) */}
      <Dialog open={!!informeParaImprimir} onOpenChange={(o) => !o && setInformeParaImprimir(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4" /> {informeParaImprimir?.titulo ?? 'Informe'}
            </DialogTitle>
          </DialogHeader>
          {informeParaImprimir && (
            <>
              <div className="solo-impresion informe-impresion bg-white text-black rounded-lg border p-6 text-[13px] leading-relaxed">
                <header className="border-b border-black/20 pb-3 mb-4">
                  <p className="font-bold text-base">Te Reparo</p>
                  <p className="text-sm">{informeParaImprimir.titulo}</p>
                  <p className="text-xs opacity-70">Generado {fmtFechaHora(new Date().toISOString())}</p>
                </header>
                <InformeMarkdown contenido={informeParaImprimir.contenido} />
              </div>
              <div className="flex gap-2 justify-end pt-2">
                <Button variant="outline" onClick={() => setInformeParaImprimir(null)}>
                  Cerrar
                </Button>
                <Button onClick={() => window.print()} className="bg-brand-red hover:bg-brand-red-hover">
                  <Printer className="h-4 w-4 mr-2" /> Imprimir / Guardar PDF
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ============================================================
// Burbuja REPORTE: formulario (estado LISTA) o informe (resto)
// ============================================================
function BurbujaReporte({
  mensaje,
  generando,
  onGenerar,
  onImprimir,
}: {
  mensaje: Mensaje
  generando: boolean
  onGenerar: (params: { plantilla: PlantillaUI; desde: string; hasta: string; todosTalleres: boolean }) => Promise<void>
  onImprimir: (titulo: string, contenido: string) => void
}) {
  const payload = mensaje.payload ?? {}

  if (payload.estado === 'LISTA') {
    return <FormularioReporte parametros={payload.parametros ?? {}} generando={generando} onGenerar={onGenerar} />
  }

  const titulo = payload.titulo ?? 'Informe'
  const imprimible = (mensaje.contenido?.trim().length ?? 0) > 0

  return (
    <div className="space-y-2 w-full">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="font-semibold flex items-center gap-1.5">
          <FileText className="h-4 w-4 shrink-0" /> {titulo}
        </p>
        {payload.estado === 'GENERANDO' ? (
          <Badge variant="secondary" className="font-normal">
            <Loader2 className="h-3 w-3 mr-1 animate-spin" /> Redactando…
          </Badge>
        ) : payload.estado === 'PARCIAL' ? (
          <Badge variant="destructive" className="font-normal">
            <AlertTriangle className="h-3 w-3 mr-1" /> Parcial
          </Badge>
        ) : payload.estado === 'FALLO' ? (
          <Badge variant="destructive" className="font-normal">
            Falló
          </Badge>
        ) : (
          <Badge className="bg-emerald-600 font-normal">Guardado</Badge>
        )}
      </div>

      {imprimible ? (
        <InformeMarkdown contenido={mensaje.contenido} />
      ) : payload.estado === 'GENERANDO' ? (
        <p className="text-muted-foreground text-xs">Consultando la base de datos del negocio…</p>
      ) : null}

      {imprimible && (payload.estado === 'GENERADO' || payload.estado === 'PARCIAL') && (
        <div className="flex gap-1.5 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => descargarMD(titulo, mensaje.contenido)}
            title="Descargar el informe en Markdown"
          >
            <Download className="h-3.5 w-3.5 mr-1" /> Descargar .md
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onImprimir(titulo, mensaje.contenido)}
            title="Imprimir o guardar como PDF"
          >
            <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir / PDF
          </Button>
          {payload.pregunta ? (
            <span className="text-[11px] text-muted-foreground self-center max-w-[220px] truncate" title={payload.pregunta}>
              ❓ {payload.pregunta}
            </span>
          ) : payload.desde ? (
            <span className="text-[11px] text-muted-foreground self-center">
              {payload.todosLosTalleres ? 'todos los talleres · ' : ''}{payload.desde} → {payload.hasta}
            </span>
          ) : null}
        </div>
      )}
    </div>
  )
}

// ============================================================
// Formulario de la tarjeta REPORTE (estado LISTA)
// ============================================================
function FormularioReporte({
  parametros,
  generando,
  onGenerar,
}: {
  parametros: Record<string, string>
  generando: boolean
  onGenerar: (params: { plantilla: PlantillaUI; desde: string; hasta: string; todosTalleres: boolean }) => Promise<void>
}) {
  // Prefill desde los parámetros que extrajo el enrutador de intención.
  const rangoInicial = rangoDeTexto(
    parametros.periodo ?? parametros.period ?? parametros['período']
  )
  const [plantilla, setPlantilla] = useState<PlantillaUI>(
    plantillaDeTexto(parametros.plantilla ?? parametros.informe ?? parametros.tipo) ?? 'VENTAS'
  )
  const [desde, setDesde] = useState(rangoInicial.desde)
  const [hasta, setHasta] = useState(rangoInicial.hasta)
  const [todosTalleres, setTodosTalleres] = useState(false)

  const plantillaDef = PLANTILLAS_UI.find((p) => p.id === plantilla)
  const hoy = hoyEtiqueta() // día civil local (la zona del negocio), no UTC
  const valido = desde <= hasta && desde >= '2020-01-01' && hasta <= hoy

  return (
    <div className="space-y-3 w-full">
      <p className="font-semibold flex items-center gap-1.5">
        <span aria-hidden>📊</span> Reportes
      </p>
      <p className="text-xs text-muted-foreground">
        Las cifras las calcula el sistema sobre la base de datos real; la IA redacta el análisis.
        El informe queda guardado y se puede exportar.
      </p>

      <div className="space-y-1.5">
        <Label htmlFor="rep-plantilla" className="text-xs">Plantilla</Label>
        <Select value={plantilla} onValueChange={(v) => setPlantilla(v as PlantillaUI)}>
          <SelectTrigger id="rep-plantilla" className="w-full bg-background">
            <SelectValue placeholder="Elija el tipo de informe" />
          </SelectTrigger>
          <SelectContent>
            {PLANTILLAS_UI.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.titulo}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {plantillaDef && <p className="text-[11px] text-muted-foreground">{plantillaDef.descripcion}</p>}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="rep-desde" className="text-xs">Desde</Label>
          <Input id="rep-desde" type="date" value={desde} max={hasta} min="2020-01-01" onChange={(e) => setDesde(e.target.value)} className="bg-background" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rep-hasta" className="text-xs">Hasta</Label>
          <Input id="rep-hasta" type="date" value={hasta} max={hoy} min={desde} onChange={(e) => setHasta(e.target.value)} className="bg-background" />
        </div>
      </div>

      <div className="flex items-center justify-between rounded-lg border bg-background/60 px-3 py-2">
        <div>
          <Label htmlFor="rep-todos" className="text-xs font-normal cursor-pointer">
            Incluir todos los talleres
          </Label>
          <p className="text-[11px] text-muted-foreground">
            {todosTalleres ? 'Compara el negocio completo (ambos talleres).' : 'Solo el taller activo.'}
          </p>
        </div>
        <Switch id="rep-todos" checked={todosTalleres} onCheckedChange={setTodosTalleres} />
      </div>

      <Button
        className="w-full bg-brand-red hover:bg-brand-red-hover"
        disabled={generando || !valido}
        onClick={() => void onGenerar({ plantilla, desde, hasta, todosTalleres })}
      >
        {generando ? (
          <>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Generando informe…
          </>
        ) : (
          'Generar informe'
        )}
      </Button>
      {!valido && <p className="text-[11px] text-destructive">Revise las fechas: el desde debe ser anterior al hasta y no pueden ser futuras.</p>}
    </div>
  )
}

// ============================================================
// Utilidades
// ============================================================

/** Descarga el informe como archivo Markdown. */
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
  a.download = `informe-${slug || 'te-reparo'}.md`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(a.href)
}

/** Tarjeta de acción aún no disponible (fases futuras). */
function TarjetaAccion({
  tipo,
  payload,
}: {
  tipo: string
  payload?: PayloadTarjeta | null
}) {
  const def = ACCIONES_UI.find((a) => a.tipo === tipo)
  return (
    <div className="space-y-1">
      <p className="font-semibold flex items-center gap-1.5">
        <span aria-hidden>{def?.emoji ?? '⚙️'}</span> {def?.titulo ?? tipo}
      </p>
      {payload?.parametros && Object.keys(payload.parametros).length > 0 && (
        <ul className="text-xs list-disc list-inside opacity-80">
          {Object.entries(payload.parametros).map(([k, v]) => (
            <li key={k}>
              {k}: {v}
            </li>
          ))}
        </ul>
      )}
      <Badge variant="secondary">Disponible en una próxima actualización</Badge>
    </div>
  )
}
