'use client'
// Módulo «Inteligencia Artificial» (F2, plan docs/PLAN-MODULO-IA.md §4).
// Chat con el asistente: historial persistido (AiConversacion/AiMensaje),
// chips de acción (los de fases siguientes se activan luego), enrutador de
// intención y panel lateral de conversaciones anteriores.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { toast } from 'sonner'
import { BrainCircuit, History, Loader2, Plus, Send, Trash2, X } from 'lucide-react'
import { api } from '@/lib/api-client'
import { useApp } from '@/lib/store'
import { fmtFechaHora } from '@/lib/formato'
import { ACCIONES_UI } from './ia-acciones'

interface Mensaje {
  id?: string
  rol: 'USER' | 'ASSISTANT'
  contenido: string
  tipoTarjeta?: string | null
  payload?: { parametros?: Record<string, string>; estado?: string } | null
  accion?: { tipo: string; parametros?: Record<string, string> } | null
  createdAt?: string
}

interface ConversacionResumen {
  id: string
  titulo: string
  updatedAt: string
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
  const [historial, setHistorial] = useState<ConversacionResumen[]>([])
  const [panelHistorial, setPanelHistorial] = useState(false)
  const [llamadasRestantes, setLlamadasRestantes] = useState<number | null>(null)
  const finRef = useRef<HTMLDivElement>(null)

  const cargarHistorial = useCallback(async () => {
    try {
      const res = await api.get<{ conversaciones: ConversacionResumen[] }>('/api/ia/conversaciones')
      setHistorial(res.conversaciones)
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

  const enviandoChip = enviando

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
              {mensajes.length === 0 && !enviando && (
                <div className="h-full flex items-center justify-center">
                  <div className="text-center max-w-md space-y-2 p-4">
                    <BrainCircuit className="h-10 w-10 mx-auto text-muted-foreground/40" />
                    <p className="font-medium">Pregúnteme lo que quiera del negocio</p>
                    <p className="text-sm text-muted-foreground">
                      Puede pedirme ayuda con la app, preguntar qué sé hacer, o disparar una acción con los botones de
                      abajo. Cada conversación queda guardada en el historial.
                    </p>
                  </div>
                </div>
              )}
              {mensajes.map((m, i) => (
                <div key={m.id ?? `tmp-${i}`} className={`flex ${m.rol === 'USER' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap ${
                      m.rol === 'USER'
                        ? 'bg-brand-red text-white rounded-br-sm'
                        : 'bg-muted rounded-bl-sm'
                    }`}
                  >
                    {m.tipoTarjeta ? (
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
                  disabled={!a.disponible || enviandoChip}
                  title={a.disponible ? a.descripcion : `${a.descripcion} — llegará en una próxima actualización`}
                  onClick={() => a.disponible && enviar(a.mensajeDisparo)}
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
              <Button type="submit" size="icon" disabled={enviando || !entrada.trim()} className="h-11 w-11 shrink-0 bg-brand-red hover:bg-brand-red-hover" aria-label="Enviar mensaje">
                {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </form>
            {usuario?.rol !== 'ADMIN' && null /* módulo solo ADMIN; guarda de seguridad visual */}
          </div>
        </CardContent>
      </Card>

      {/* Panel lateral: historial de conversaciones */}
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
        </SheetContent>
      </Sheet>
    </div>
  )
}

/** Tarjeta de acción renderizada dentro del chat (por ahora: en preparación). */
function TarjetaAccion({
  tipo,
  payload,
}: {
  tipo: string
  payload?: { parametros?: Record<string, string>; estado?: string } | null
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
