'use client'
// Pestaña «IA» de Configuración (F1, plan docs/PLAN-MODULO-IA.md §5):
// proveedor (OpenAI/Gemini/Anthropic), API Key (se guarda CIFRADA en el
// servidor, nunca vuelve al cliente), modelo (lista en vivo de lo que esa
// key puede usar, con fallback curado) y prueba de conexión.
//
// F6 (endurecimiento, plan §11): card «Consumo del período» — tokens y
// llamadas por funcionalidad (chat, reportes, importaciones, auditoría,
// preguntas libres) + límites por hora vigentes; y card «Mantenimiento» —
// purga de conversaciones antiguas con vista previa del conteo.
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { toast } from 'sonner'
import { BarChart3, Eraser, KeyRound, PlugZap, RefreshCw, Save, Sparkles } from 'lucide-react'
import { api } from '@/lib/api-client'
import { useGuardarConCtrlS } from '@/hooks/use-ctrl-s'
import { fmtFechaHora } from '@/lib/formato'

const PROVEEDORES = [
  { id: 'OPENAI', etiqueta: 'OpenAI' },
  { id: 'GEMINI', etiqueta: 'Google Gemini' },
  { id: 'ANTHROPIC', etiqueta: 'Anthropic (Claude)' },
] as const

interface ConfigIA {
  configurada: boolean
  proveedor?: string
  apiKeyHint?: string
  modeloPrincipal?: string
  activo?: boolean
  ultimaPruebaOk?: boolean | null
  ultimaPruebaAt?: string | null
  cifradoDisponible?: boolean
}

interface ModeloIA {
  id: string
  nombre: string
  costo: 'ECONOMICO' | 'PREMIUM'
}

interface FilaConsumo {
  clave: string
  etiqueta: string
  unidad: string
  cantidad: number
  tokensIn: number | null
  tokensOut: number | null
  nota?: string
}

interface Consumo {
  periodo: { dias: number; desde: string; hasta: string }
  porFuncionalidad: FilaConsumo[]
  totales: { cantidad: number; tokensIn: number; tokensOut: number }
  limites: {
    general: { usadas: number; restantes: number; max: number; ventana: string }
    importacion: { usadas: number; max: number; ventana: string }
  }
}

export function ConfigIA() {
  const [config, setConfig] = useState<ConfigIA | null>(null)
  const [cargando, setCargando] = useState(true)
  const [proveedor, setProveedor] = useState<string>('OPENAI')
  const [apiKey, setApiKey] = useState('')
  const [modelo, setModelo] = useState('')
  const [activo, setActivo] = useState(true)
  const [modelos, setModelos] = useState<ModeloIA[]>([])
  const [fuenteModelos, setFuenteModelos] = useState<'VIVA' | 'FALLBACK' | null>(null)
  const [cargandoModelos, setCargandoModelos] = useState(false)
  const [probando, setProbando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [prueba, setPrueba] = useState<{ ok: boolean; latenciaMs: number; mensaje: string } | null>(null)
  const [consumo, setConsumo] = useState<Consumo | null>(null)
  const [cargandoConsumo, setCargandoConsumo] = useState(false)
  const [purgaDias, setPurgaDias] = useState('30')
  const [purgaPreview, setPurgaPreview] = useState<{ conversaciones: number; mensajes: number } | null>(null)
  const [confirmarPurga, setConfirmarPurga] = useState(false)
  const [purgando, setPurgando] = useState(false)

  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const cfg = await api.get<ConfigIA>('/api/ia/config')
      setConfig(cfg)
      if (cfg.configurada) {
        setProveedor(cfg.proveedor ?? 'OPENAI')
        setModelo(cfg.modeloPrincipal ?? '')
        setActivo(cfg.activo ?? true)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al cargar la configuración IA')
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    void cargar()
  }, [cargar])

  /** Carga los contadores del período (F6). */
  const cargarConsumo = useCallback(async () => {
    setCargandoConsumo(true)
    try {
      const res = await api.get<Consumo>('/api/ia/consumo')
      setConsumo(res)
    } catch {
      setConsumo(null) // accesorio: no interrumpir la configuración
    } finally {
      setCargandoConsumo(false)
    }
  }, [])

  useEffect(() => {
    void cargarConsumo()
  }, [cargarConsumo])

  /** Vista previa de la purga para el selector de días actual. */
  useEffect(() => {
    let vigente = true
    setPurgaPreview(null)
    api
      .get<{ dias: number; conversaciones: number; mensajes: number }>(`/api/ia/conversaciones/purga?dias=${purgaDias}`)
      .then((r) => {
        if (vigente) setPurgaPreview({ conversaciones: r.conversaciones, mensajes: r.mensajes })
      })
      .catch(() => {
        if (vigente) setPurgaPreview(null)
      })
    return () => {
      vigente = false
    }
  }, [purgaDias, confirmarPurga])

  async function ejecutarPurga() {
    setPurgando(true)
    try {
      const res = await api.post<{ ok: boolean; conversaciones: number; mensajes: number }>('/api/ia/conversaciones/purga', {
        dias: parseInt(purgaDias, 10),
      })
      toast.success(`Purga lista: ${res.conversaciones} conversaciones y ${res.mensajes} mensajes eliminados`)
      setConfirmarPurga(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al purgar')
    } finally {
      setPurgando(false)
    }
  }

  /** Trae los modelos del proveedor con la key del formulario (o la guardada). */
  const cargarModelos = useCallback(
    async (prov: string, key: string) => {
      setCargandoModelos(true)
      try {
        const res = await api.post<{ modelos: ModeloIA[]; fuente: 'VIVA' | 'FALLBACK' }>('/api/ia/modelos', {
          proveedor: prov,
          ...(key ? { apiKey: key } : {}),
        })
        setModelos(res.modelos)
        setFuenteModelos(res.fuente)
        // Default: el primer económico (o el guardado si está en la lista).
        const guardado = res.modelos.find((m) => m.id === modelo)
        setModelo(guardado?.id ?? res.modelos.find((m) => m.costo === 'ECONOMICO')?.id ?? res.modelos[0]?.id ?? '')
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Error al listar modelos')
      } finally {
        setCargandoModelos(false)
      }
    },
    [modelo]
  )

  async function probarConexion() {
    setProbando(true)
    setPrueba(null)
    try {
      const res = await api.post<{ ok: boolean; latenciaMs: number; mensaje: string }>('/api/ia/probar', {
        proveedor,
        ...(apiKey ? { apiKey } : {}),
        ...(modelo ? { modelo } : {}),
      })
      setPrueba(res)
      if (res.ok) toast.success(`Conexión correcta (${res.latenciaMs} ms)`)
      else toast.error(res.mensaje)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al probar la conexión')
    } finally {
      setProbando(false)
    }
  }

  async function guardar() {
    if (!modelo) {
      toast.error('Seleccione un modelo')
      return
    }
    setGuardando(true)
    try {
      await api.patch('/api/ia/config', {
        proveedor,
        apiKey: apiKey || undefined, // vacía = conservar la guardada
        modeloPrincipal: modelo,
        activo,
      })
      toast.success('Configuración IA guardada')
      setApiKey('')
      await cargar()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al guardar')
    } finally {
      setGuardando(false)
    }
  }

  useGuardarConCtrlS(guardar)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-brand-red" /> Proveedor de Inteligencia Artificial
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 max-w-lg">
          {config && !config.cifradoDisponible && (
            <p className="text-sm text-destructive">
              El servidor no tiene <code>AI_ENC_KEY</code> configurada: no se puede guardar la API Key. Añádala al
              entorno (ver <code>.env.example</code>) y reinicie.
            </p>
          )}
          {cargando ? (
            <p className="text-sm text-muted-foreground">Cargando…</p>
          ) : (
            <>
              <div>
                <Label htmlFor="ia-proveedor">Proveedor</Label>
                <Select
                  value={proveedor}
                  onValueChange={(v) => {
                    setProveedor(v)
                    setModelos([])
                    setModelo('')
                    setPrueba(null)
                  }}
                >
                  <SelectTrigger id="ia-proveedor">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROVEEDORES.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.etiqueta}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="ia-key">
                  API Key{' '}
                  {config?.configurada && config.proveedor === proveedor && config.apiKeyHint && (
                    <span className="text-muted-foreground font-normal">
                      (guardada: {config.apiKeyHint} — deje vacío para conservarla)
                    </span>
                  )}
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="ia-key"
                    type="password"
                    placeholder={config?.configurada && config.proveedor === proveedor ? '••••••••••••' : 'sk-…'}
                    value={apiKey}
                    autoComplete="off"
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void cargarModelos(proveedor, apiKey)}
                    disabled={cargandoModelos || (!apiKey && !(config?.configurada && config.proveedor === proveedor))}
                  >
                    <RefreshCw className={`h-4 w-4 mr-1 ${cargandoModelos ? 'animate-spin' : ''}`} />
                    Modelos
                  </Button>
                </div>
              </div>

              {modelos.length > 0 && (
                <div>
                  <Label htmlFor="ia-modelo">
                    Modelo {fuenteModelos === 'FALLBACK' && <span className="text-amber-600 font-normal">(lista de respaldo — no se pudo consultar el proveedor)</span>}
                  </Label>
                  <Select value={modelo} onValueChange={setModelo}>
                    <SelectTrigger id="ia-modelo">
                      <SelectValue placeholder="Seleccione un modelo" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {modelos.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          <span className="flex items-center gap-2">
                            {m.nombre}
                            <Badge variant={m.costo === 'ECONOMICO' ? 'secondary' : 'outline'} className="text-[10px]">
                              {m.costo === 'ECONOMICO' ? 'económico' : 'premium'}
                            </Badge>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground mt-1">
                    Lista en vivo de los modelos que su API Key puede usar. Se recomienda el económico para el uso
                    diario.
                  </p>
                </div>
              )}

              <div className="flex items-center gap-2">
                <Switch id="ia-activo" checked={activo} onCheckedChange={setActivo} />
                <Label htmlFor="ia-activo">Módulo IA activo</Label>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Button variant="outline" onClick={() => void probarConexion()} disabled={probando || !modelo}>
                  <PlugZap className={`h-4 w-4 mr-1 ${probando ? 'animate-pulse' : ''}`} />
                  {probando ? 'Probando…' : 'Probar conexión'}
                </Button>
                <Button onClick={() => void guardar()} disabled={guardando || !modelo} className="bg-brand-red hover:bg-brand-red-hover">
                  <Save className="h-4 w-4 mr-1" /> {guardando ? 'Guardando…' : 'Guardar'}
                </Button>
              </div>

              {prueba && (
                <p className={`text-sm ${prueba.ok ? 'text-emerald-600' : 'text-destructive'}`}>
                  {prueba.ok ? '✓' : '✗'} {prueba.mensaje} ({prueba.latenciaMs} ms)
                </p>
              )}

              {config?.configurada && config.ultimaPruebaAt && (
                <p className="text-xs text-muted-foreground">
                  Última prueba con la config guardada: {config.ultimaPruebaOk ? 'correcta ✓' : 'fallida ✗'} —{' '}
                  {fmtFechaHora(config.ultimaPruebaAt)}
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <KeyRound className="h-4 w-4" /> Privacidad y seguridad
          </CardTitle>
        </CardHeader>
        <CardContent className="max-w-lg space-y-2 text-sm text-muted-foreground">
          <p>
            La API Key se guarda <strong>cifrada</strong> (AES-256-GCM) en la base de datos; nunca se muestra de
            nuevo ni se envía al navegador. Para consultar datos, el módulo IA enviará información del negocio
            (agregados de ventas, productos y sus categorías) al proveedor elegido para generar los análisis.
          </p>
          <p>
            Cada informe y acción quedará registrado en la auditoría. El uso consume créditos de su cuenta con el
            proveedor según sus tarifas.
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-brand-red" /> Consumo del período
          </CardTitle>
        </CardHeader>
        <CardContent className="max-w-xl space-y-3">
          {cargandoConsumo ? (
            <p className="text-sm text-muted-foreground">Cargando…</p>
          ) : !consumo ? (
            <p className="text-sm text-muted-foreground">Sin datos de consumo todavía.</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Últimos {consumo.periodo.dias} días. Los tokens son el consumo real reportado por el
                proveedor; las llamadas se cuentan por funcionalidad.
              </p>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left text-xs">
                      <th className="px-3 py-2 font-semibold">Funcionalidad</th>
                      <th className="px-3 py-2 font-semibold text-right">Cantidad</th>
                      <th className="px-3 py-2 font-semibold text-right">Tokens in</th>
                      <th className="px-3 py-2 font-semibold text-right">Tokens out</th>
                    </tr>
                  </thead>
                  <tbody>
                    {consumo.porFuncionalidad.map((f) => (
                      <tr key={f.clave} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          <p className="font-medium">{f.etiqueta}</p>
                          {f.nota && <p className="text-[11px] text-muted-foreground">{f.nota}</p>}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {f.cantidad.toLocaleString('es')}{' '}
                          <span className="text-[11px] text-muted-foreground">{f.unidad}</span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {f.tokensIn === null ? '—' : f.tokensIn.toLocaleString('es')}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {f.tokensOut === null ? '—' : f.tokensOut.toLocaleString('es')}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-muted/30">
                      <td className="px-3 py-2 font-semibold">Total</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {consumo.totales.cantidad.toLocaleString('es')}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {consumo.totales.tokensIn.toLocaleString('es')}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {consumo.totales.tokensOut.toLocaleString('es')}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="secondary" className="font-normal">
                  Límite general: {consumo.limites.general.usadas}/{consumo.limites.general.max} por{' '}
                  {consumo.limites.general.ventana} · quedan{' '}
                  {Math.max(0, consumo.limites.general.max - consumo.limites.general.usadas)}
                </Badge>
                <Badge variant="secondary" className="font-normal">
                  Importaciones: {consumo.limites.importacion.usadas}/{consumo.limites.importacion.max} por{' '}
                  {consumo.limites.importacion.ventana}
                </Badge>
              </div>
              <Button variant="outline" size="sm" onClick={() => void cargarConsumo()}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" /> Actualizar
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Eraser className="h-4 w-4 text-brand-red" /> Mantenimiento de conversaciones
          </CardTitle>
        </CardHeader>
        <CardContent className="max-w-xl space-y-3">
          <p className="text-sm text-muted-foreground">
            Las conversaciones del chat con sus mensajes se acumulan con el uso. Puede purgar las
            antiguas de todos los usuarios del negocio; los informes guardados NO se tocan.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Conservar las de los últimos</Label>
              <Select value={purgaDias} onValueChange={setPurgaDias}>
                <SelectTrigger className="w-44 bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 días</SelectItem>
                  <SelectItem value="30">30 días</SelectItem>
                  <SelectItem value="60">60 días</SelectItem>
                  <SelectItem value="90">90 días</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              disabled={purgando || !purgaPreview || purgaPreview.conversaciones === 0}
              onClick={() => setConfirmarPurga(true)}
            >
              <Eraser className="h-4 w-4 mr-1" /> Purgar antiguas
            </Button>
          </div>
          {purgaPreview && (
            <p className="text-xs text-muted-foreground">
              {purgaPreview.conversaciones === 0
                ? 'No hay conversaciones antiguas con ese criterio: nada que purgar.'
                : `Se eliminarían ${purgaPreview.conversaciones} conversaciones (${purgaPreview.mensajes} mensajes) con más de ${purgaDias} días sin actividad.`}
            </p>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={confirmarPurga} onOpenChange={setConfirmarPurga}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Purgar las conversaciones de más de {purgaDias} días?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminarán permanentemente {purgaPreview?.conversaciones ?? 0} conversaciones y{' '}
              {purgaPreview?.mensajes ?? 0} mensajes del historial del chat (de todos los usuarios).
              Los informes guardados no se tocan. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={purgando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={purgando}
              onClick={(e) => {
                e.preventDefault() // mantener el diálogo abierto hasta terminar
                void ejecutarPurga()
              }}
              className="bg-brand-red hover:bg-brand-red-hover"
            >
              {purgando ? 'Purgando…' : 'Sí, purgar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
