'use client'
// Módulo IA · F5 — acción 🧹 Auditoría: tarjeta del chat + panel de correcciones.
//
// TarjetaAuditoria (burbuja del chat):
//  · LISTA: qué se revisa + interruptor «afinar con IA» (1 llamada) + Analizar.
//  · ANALIZANDO → HALLAZGOS: resumen por severidad y regla + botón «Abrir
//    panel de correcciones». Los hallazgos no se persisten (plan §9): viven
//    en memoria del cliente y se recalculan al volver a analizar.
//  · APLICADO: resumen de lo aplicado (la tarjeta del historial muestra lo
//    mismo, con «Volver a analizar»).
//
// PanelAuditoria (pantalla completa, no en el chat):
//  · Tabla de hallazgos con severidad, regla, producto, detalle y diff
//    antes → después de cada corrección propuesta.
//  · Filtros por severidad, regla y «solo corregibles»; casillas
//    (preseleccionadas las corregibles); duplicados lado a lado; grupos de
//    categorías variantes con sus formas.
//  · «Aplicar N correcciones» → /api/ia/auditoria/aplicar (transacción en
//    servidor con registrarLog por producto). La IA nunca escribe directo.
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { AlertTriangle, ArrowRight, Check, Loader2, Sparkles, Wrench, X } from 'lucide-react'
import { api } from '@/lib/api-client'

// ============================================================
// Tipos compartidos con la API (espejo del servidor, reglas.ts)
// ============================================================

type Severidad = 'ALTA' | 'MEDIA' | 'BAJA'

interface CorreccionCampo {
  campo: string
  etiqueta: string
  antes: string
  despues: string
  valor: string | number
}

interface Hallazgo {
  id: string
  regla: string
  severidad: Severidad
  productoId: string | null
  codigo: string
  nombre: string
  detalle: string
  correcciones: CorreccionCampo[]
  origen: 'REGLA' | 'IA'
  confianza?: number
  extra?: {
    variantes?: Array<{ nombre: string; n: number }>
    productoIds?: string[]
    par?: { id: string; codigo: string; nombre: string; precio: number; moneda: string; cantidad: number; categoria: string }
  }
}

export interface ResumenAuditoria {
  productosAnalizados: number
  productosInactivos: number
  total: number
  porSeveridad: Record<Severidad, number>
  porRegla: Record<string, number>
  corregibles: number
  truncadas?: Record<string, number>
  conIa: boolean
  iaNota: string | null
  analizadoAt: string
}

export interface ResumenAplicacion {
  correcciones: number
  productos: number
  errores: number
  detalleErrores?: Array<{ codigo: string; error: string }>
}

export interface PayloadAuditoria {
  estado?: string
  parametros?: Record<string, string>
  /** Resumen del análisis (clave propia: el payload de importar usa «resumen»). */
  resumenAuditoria?: ResumenAuditoria
  resumenAplicado?: ResumenAplicacion
}

/** Espejo del catálogo de reglas del servidor (rótulos para la UI). */
const REGLAS_UI: Record<string, { titulo: string; corrige: boolean }> = {
  STOCK_NEGATIVO: { titulo: 'Stock negativo', corrige: false },
  DERIVA_STOCK: { titulo: 'Deriva stock ↔ movimientos', corrige: true },
  VENTA_PERDIDA: { titulo: 'Venta a pérdida', corrige: false },
  COSTO_CERO: { titulo: 'Costo sin registrar', corrige: true },
  PRECIO_CERO: { titulo: 'Precio en cero', corrige: false },
  STOCK_MINIMO: { titulo: 'Stock bajo mínimo', corrige: false },
  BARRAS_VACIO: { titulo: 'Código de barras vacío', corrige: true },
  MONEDA_INVALIDA: { titulo: 'Moneda inválida', corrige: true },
  NEGATIVO_IMPOSIBLE: { titulo: 'Negativos imposibles', corrige: true },
  SERVICIO_STOCK: { titulo: 'Servicio con stock', corrige: true },
  CATEGORIA_VARIANTE: { titulo: 'Categorías variantes', corrige: true },
  DUPLICADO: { titulo: 'Posibles duplicados', corrige: false },
}

const COLOR_SEVERIDAD: Record<Severidad, string> = {
  ALTA: 'bg-destructive text-white',
  MEDIA: 'bg-amber-500 text-white',
  BAJA: 'bg-sky-600 text-white',
}

const POR_PAGINA = 25

// ============================================================
// Tarjeta del chat
// ============================================================

export function TarjetaAuditoria({
  mensaje,
  tallerId,
  conversacionId,
  onRefrescarHistorial,
}: {
  mensaje: { payload?: PayloadAuditoria | null }
  tallerId: string | null | undefined
  conversacionId: string | null
  onRefrescarHistorial: () => void
}) {
  const payload = mensaje.payload ?? {}
  // Tarjeta restaurada del historial: llega con resumen (HALLAZGOS/APLICADO)
  // pero sin hallazgos en memoria → muestra resumen y ofrece re-analizar.
  const [fase, setFase] = useState<string>(
    payload.estado === 'APLICADO' ? 'APLICADO' : payload.resumenAuditoria ? 'RESUMEN' : 'LISTA'
  )
  const [conIa, setConIa] = useState(true)
  const [ocupado, setOcupado] = useState(false)
  const [hallazgos, setHallazgos] = useState<Hallazgo[] | null>(null)
  const [resumen, setResumen] = useState<ResumenAuditoria | null>(payload.resumenAuditoria ?? null)
  const [resumenAplicado, setResumenAplicado] = useState<ResumenAplicacion | null>(payload.resumenAplicado ?? null)
  const [error, setError] = useState<string | null>(null)
  const [panelAbierto, setPanelAbierto] = useState(false)

  async function analizar(): Promise<void> {
    if (!tallerId || ocupado) return
    setOcupado(true)
    setFase('ANALIZANDO')
    setError(null)
    try {
      const res = await api.post<{ hallazgos: Hallazgo[]; resumen: ResumenAuditoria }>('/api/ia/auditoria', {
        tallerId,
        conIa,
        ...(conversacionId ? { conversacionId } : {}),
      })
      setHallazgos(res.hallazgos)
      setResumen(res.resumen)
      setFase('HALLAZGOS')
      if (res.resumen.total === 0) toast.success('Inventario limpio: no encontré problemas')
      onRefrescarHistorial()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al analizar')
      setFase('FALLO')
    } finally {
      setOcupado(false)
    }
  }

  function onAplicado(r: ResumenAplicacion): void {
    setResumenAplicado(r)
    setFase('APLICADO')
    setPanelAbierto(false)
    if (r.errores === 0) toast.success(`Correcciones aplicadas: ${r.correcciones} en ${r.productos} producto${r.productos === 1 ? '' : 's'}`)
    else toast.warning(`Aplicadas ${r.correcciones}; ${r.errores} no se pudieron aplicar`)
    onRefrescarHistorial()
  }

  return (
    <div className="space-y-2.5 w-full">
      <p className="font-semibold flex items-center gap-1.5">
        <span aria-hidden>🧹</span> Auditoría de inventario
      </p>

      {fase === 'LISTA' && (
        <>
          <p className="text-xs text-muted-foreground">
            Reviso el inventario del taller con reglas exactas: stock negativo o descuadrado con los
            movimientos, ventas a pérdida, costos sin registrar, categorías escritas de varias formas y
            posibles duplicados. Le muestro cada hallazgo con su corrección propuesta y <b>nada se aplica
            sin su aprobación</b>.
          </p>
          <div className="flex items-center justify-between rounded-lg border bg-background/60 px-3 py-2">
            <div className="pr-2">
              <p className="text-xs font-medium">Afinar con IA (1 llamada)</p>
              <p className="text-[11px] text-muted-foreground">
                Propone la categoría canónica y confirma cuáles duplicados lo son de verdad. Sin
                proveedor configurado, se usa el análisis mecánico.
              </p>
            </div>
            <Switch checked={conIa} onCheckedChange={setConIa} aria-label="Afinar con IA" />
          </div>
          <Button className="w-full bg-brand-red hover:bg-brand-red-hover" disabled={!tallerId || ocupado} onClick={() => void analizar()}>
            <Sparkles className="h-4 w-4 mr-2" /> Analizar inventario
          </Button>
        </>
      )}

      {fase === 'ANALIZANDO' && (
        <p className="text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Revisando el catálogo y los movimientos…
        </p>
      )}

      {fase === 'HALLAZGOS' && resumen && hallazgos && (
        <>
          <ResumenSeveridad resumen={resumen} />
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(resumen.porRegla).map(([regla, n]) => (
              <Badge key={regla} variant="secondary" className="font-normal">
                {REGLAS_UI[regla]?.titulo ?? regla}: {n}
              </Badge>
            ))}
          </div>
          {resumen.iaNota && (
            <p className="text-[11px] text-muted-foreground">
              IA: {resumen.iaNota}
            </p>
          )}
          <div className="flex gap-1.5 flex-wrap">
            {resumen.corregibles > 0 && (
              <Button size="sm" className="bg-brand-red hover:bg-brand-red-hover" onClick={() => setPanelAbierto(true)}>
                <Wrench className="h-3.5 w-3.5 mr-1" /> Abrir panel de correcciones ({resumen.corregibles})
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={ocupado} onClick={() => void analizar()}>
              <Loader2 className={ocupado ? 'h-3.5 w-3.5 mr-1 animate-spin' : 'hidden'} /> Volver a analizar
            </Button>
          </div>
        </>
      )}

      {/* Tarjeta restaurada del historial (sin hallazgos en memoria) */}
      {fase === 'RESUMEN' && resumen && (
        <>
          <ResumenSeveridad resumen={resumen} />
          <p className="text-[11px] text-muted-foreground">
            Análisis del {new Date(resumen.analizadoAt).toLocaleString('es-CU')}. Los hallazgos se calculan
            en vivo: vuelva a analizar para verlos con los datos de ahora.
          </p>
          <Button size="sm" variant="outline" disabled={ocupado || !tallerId} onClick={() => void analizar()}>
            Volver a analizar
          </Button>
        </>
      )}

      {fase === 'APLICADO' && resumenAplicado && (
        <>
          <p className="text-sm">
            <Check className="inline h-4 w-4 text-emerald-600 mr-1" />
            Correcciones aplicadas: <b>{resumenAplicado.correcciones}</b> en{' '}
            <b>{resumenAplicado.productos}</b> producto{resumenAplicado.productos === 1 ? '' : 's'}
            {resumenAplicado.errores > 0 && <> · {resumenAplicado.errores} no se pudieron aplicar</>}.
          </p>
          {resumenAplicado.detalleErrores && resumenAplicado.detalleErrores.length > 0 && (
            <ul className="text-[11px] text-muted-foreground list-disc list-inside">
              {resumenAplicado.detalleErrores.map((e, i) => (
                <li key={i}>
                  {e.codigo}: {e.error}
                </li>
              ))}
            </ul>
          )}
          <Button size="sm" variant="outline" disabled={ocupado || !tallerId} onClick={() => void analizar()}>
            Volver a analizar
          </Button>
        </>
      )}

      {fase === 'FALLO' && (
        <>
          <p className="text-sm text-destructive flex items-start gap-1.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            {error ?? 'No se pudo analizar el inventario.'}
          </p>
          <Button size="sm" variant="outline" disabled={ocupado} onClick={() => void analizar()}>
            Reintentar
          </Button>
        </>
      )}

      {hallazgos && (
        <PanelAuditoria
          abierto={panelAbierto}
          onCerrar={() => setPanelAbierto(false)}
          hallazgos={hallazgos}
          tallerId={tallerId!}
          conversacionId={conversacionId}
          onAplicado={onAplicado}
        />
      )}
    </div>
  )
}

function ResumenSeveridad({ resumen }: { resumen: ResumenAuditoria }) {
  return (
    <div className="grid grid-cols-3 gap-1.5 text-center">
      {(['ALTA', 'MEDIA', 'BAJA'] as Severidad[]).map((s) => (
        <div key={s} className="rounded-lg border bg-background/60 px-2 py-1.5">
          <p className="text-lg font-bold leading-none">{resumen.porSeveridad[s]}</p>
          <p className="text-[10px] text-muted-foreground mt-1">
            {s === 'ALTA' ? 'Alta' : s === 'MEDIA' ? 'Media' : 'Baja'}
          </p>
        </div>
      ))}
    </div>
  )
}

// ============================================================
// Panel de correcciones (pantalla completa)
// ============================================================

export function PanelAuditoria({
  abierto,
  onCerrar,
  hallazgos,
  tallerId,
  conversacionId,
  onAplicado,
}: {
  abierto: boolean
  onCerrar: () => void
  hallazgos: Hallazgo[]
  tallerId: string
  conversacionId: string | null
  onAplicado: (resumen: ResumenAplicacion) => void
}) {
  const [seleccion, setSeleccion] = useState<Set<string>>(
    () => new Set(hallazgos.filter((h) => h.correcciones.length > 0).map((h) => h.id))
  )
  const [filtroSeveridad, setFiltroSeveridad] = useState<'TODAS' | Severidad>('TODAS')
  const [filtroRegla, setFiltroRegla] = useState<string>('TODAS')
  const [soloCorregibles, setSoloCorregibles] = useState(false)
  const [pagina, setPagina] = useState(0)
  const [aplicando, setAplicando] = useState(false)

  const reglasPresentes = useMemo(() => {
    const s = new Set(hallazgos.map((h) => h.regla))
    return [...s].sort((a, b) => (hallazgos.filter((h) => h.regla === b).length - hallazgos.filter((h) => h.regla === a).length))
  }, [hallazgos])

  const filtrados = useMemo(
    () =>
      hallazgos.filter(
        (h) =>
          (filtroSeveridad === 'TODAS' || h.severidad === filtroSeveridad) &&
          (filtroRegla === 'TODAS' || h.regla === filtroRegla) &&
          (!soloCorregibles || h.correcciones.length > 0)
      ),
    [hallazgos, filtroSeveridad, filtroRegla, soloCorregibles]
  )

  const totalPaginas = Math.max(1, Math.ceil(filtrados.length / POR_PAGINA))
  const paginaSegura = Math.min(pagina, totalPaginas - 1)
  const visibles = filtrados.slice(paginaSegura * POR_PAGINA, paginaSegura * POR_PAGINA + POR_PAGINA)

  const seleccionadas = hallazgos.filter((h) => seleccion.has(h.id))
  const corregiblesSeleccionadas = seleccionadas.filter((h) => h.correcciones.length > 0)

  function alternar(id: string): void {
    setSeleccion((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  function alternarVisibles(checked: boolean): void {
    setSeleccion((s) => {
      const n = new Set(s)
      for (const h of visibles) {
        // los informativos (sin corrección) no se pueden «aplicar»
        if (h.correcciones.length === 0) continue
        if (checked) n.add(h.id)
        else n.delete(h.id)
      }
      return n
    })
  }

  /** Expande la selección a la lista de correcciones que espera la API. */
  function construirCorrecciones(): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = []
    for (const h of corregiblesSeleccionadas) {
      if (h.regla === 'CATEGORIA_VARIANTE') {
        const ids = h.extra?.productoIds ?? []
        const valor = h.correcciones[0]?.valor
        if (!valor) continue
        for (const productoId of ids) {
          out.push({ productoId, campos: { categoria: valor } })
        }
        continue
      }
      const campos: Record<string, string | number> = {}
      let ajuste: number | undefined
      let cuadre: boolean | undefined
      let motivo: string | undefined
      for (const c of h.correcciones) {
        if (c.campo === 'cuadre-historial') {
          ajuste = Number(c.valor)
          cuadre = true
          motivo = 'Auditoría IA: cuadre del historial con el stock'
        } else if (c.campo === 'ajuste-stock') {
          ajuste = Number(c.valor)
          motivo = 'Auditoría IA: stock de servicio a cero'
        } else {
          campos[c.campo] = c.valor
        }
      }
      if (!h.productoId) continue
      out.push({
        productoId: h.productoId,
        ...(Object.keys(campos).length > 0 ? { campos } : {}),
        ...(ajuste !== undefined ? { ajuste, cuadre, motivo } : {}),
      })
    }
    return out
  }

  async function aplicar(): Promise<void> {
    const correcciones = construirCorrecciones()
    if (correcciones.length === 0 || aplicando) return
    setAplicando(true)
    try {
      const res = await api.post<ResumenAplicacion>('/api/ia/auditoria/aplicar', {
        tallerId,
        ...(conversacionId ? { conversacionId } : {}),
        correcciones,
      })
      onAplicado(res)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al aplicar las correcciones')
    } finally {
      setAplicando(false)
    }
  }

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-w-6xl h-[92vh] flex flex-col p-0 gap-0">
        <DialogHeader className="p-4 border-b shrink-0">
          <DialogTitle className="text-base flex items-center justify-between">
            <span className="flex items-center gap-2">
              <Wrench className="h-4 w-4" /> Panel de correcciones — {hallazgos.length} hallazgo{hallazgos.length === 1 ? '' : 's'}
            </span>
            <button onClick={onCerrar} className="rounded-sm opacity-70 hover:opacity-100" aria-label="Cerrar">
              <X className="h-4 w-4" />
            </button>
          </DialogTitle>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Select value={filtroSeveridad} onValueChange={(v) => { setFiltroSeveridad(v as 'TODAS' | Severidad); setPagina(0) }}>
              <SelectTrigger className="w-[130px] h-8 bg-background text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODAS">Toda severidad</SelectItem>
                <SelectItem value="ALTA">Alta</SelectItem>
                <SelectItem value="MEDIA">Media</SelectItem>
                <SelectItem value="BAJA">Baja</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filtroRegla} onValueChange={(v) => { setFiltroRegla(v); setPagina(0) }}>
              <SelectTrigger className="w-[240px] h-8 bg-background text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODAS">Todas las reglas</SelectItem>
                {reglasPresentes.map((r) => (
                  <SelectItem key={r} value={r}>
                    {REGLAS_UI[r]?.titulo ?? r} ({hallazgos.filter((h) => h.regla === r).length})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none">
              <Checkbox checked={soloCorregibles} onCheckedChange={(c) => { setSoloCorregibles(c === true); setPagina(0) }} />
              Solo corregibles
            </label>
            <span className="text-xs text-muted-foreground ml-auto">
              {filtrados.length} de {hallazgos.length} · {corregiblesSeleccionadas.length} seleccionada{corregiblesSeleccionadas.length === 1 ? '' : 's'}
            </span>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted/95 backdrop-blur z-10">
              <tr className="text-left">
                <th className="px-2 py-2 w-8">
                  <Checkbox
                    aria-label="Seleccionar las corregibles de esta página"
                    checked={visibles.some((h) => h.correcciones.length > 0) && visibles.filter((h) => h.correcciones.length > 0).every((h) => seleccion.has(h.id))}
                    onCheckedChange={(c) => alternarVisibles(c === true)}
                  />
                </th>
                <th className="px-2 py-2 w-20">Severidad</th>
                <th className="px-2 py-2 w-44">Regla</th>
                <th className="px-2 py-2">Producto / detalle</th>
                <th className="px-2 py-2 w-[34%]">Corrección propuesta</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((h) => {
                const corregible = h.correcciones.length > 0
                const marcado = seleccion.has(h.id)
                return (
                  <tr key={h.id} className={`border-b align-top ${marcado ? 'bg-brand-red/5' : ''} ${!corregible ? 'opacity-80' : ''}`}>
                    <td className="px-2 py-2.5">
                      <Checkbox
                        aria-label={`Incluir hallazgo ${h.nombre}`}
                        disabled={!corregible}
                        checked={marcado}
                        onCheckedChange={() => alternar(h.id)}
                      />
                    </td>
                    <td className="px-2 py-2.5">
                      <Badge className={`font-normal ${COLOR_SEVERIDAD[h.severidad]}`}>{h.severidad}</Badge>
                    </td>
                    <td className="px-2 py-2.5">
                      <p className="font-medium">{REGLAS_UI[h.regla]?.titulo ?? h.regla}</p>
                      {h.origen === 'IA' && (
                        <Badge variant="secondary" className="mt-1 font-normal">
                          <Sparkles className="h-3 w-3 mr-1" /> IA {Math.round((h.confianza ?? 0) * 100)}%
                        </Badge>
                      )}
                      {h.origen === 'REGLA' && h.confianza !== undefined && (
                        <p className="text-[10px] text-muted-foreground mt-0.5">parecido {Math.round(h.confianza * 100)}%</p>
                      )}
                    </td>
                    <td className="px-2 py-2.5">
                      {h.regla === 'CATEGORIA_VARIANTE' ? (
                        <>
                          <p className="font-medium">{h.nombre}</p>
                          <p className="text-muted-foreground">{h.detalle}</p>
                        </>
                      ) : h.regla === 'DUPLICADO' && h.extra?.par ? (
                        <>
                          <p className="font-medium">
                            {h.codigo} · {h.nombre}
                          </p>
                          <div className="mt-1 grid grid-cols-2 gap-1.5">
                            <div className="rounded border px-1.5 py-1 bg-background/60">
                              <p className="font-medium truncate">{h.nombre}</p>
                              <p className="text-[10px] text-muted-foreground">{h.codigo}</p>
                            </div>
                            <div className="rounded border px-1.5 py-1 bg-background/60">
                              <p className="font-medium truncate">{h.extra.par.nombre}</p>
                              <p className="text-[10px] text-muted-foreground">
                                {h.extra.par.codigo} · {h.extra.par.cantidad} en stock
                              </p>
                            </div>
                          </div>
                          <p className="text-muted-foreground mt-1">{h.detalle}</p>
                        </>
                      ) : (
                        <>
                          <p className="font-medium">
                            {h.codigo} · {h.nombre}
                          </p>
                          <p className="text-muted-foreground">{h.detalle}</p>
                        </>
                      )}
                    </td>
                    <td className="px-2 py-2.5">
                      {corregible ? (
                        <div className="space-y-1">
                          {h.correcciones.map((c, i) => (
                            <div key={i} className="flex items-start gap-1.5 flex-wrap">
                              <span className="text-[10px] text-muted-foreground min-w-24">{c.etiqueta}:</span>
                              <span className="line-through text-muted-foreground">{c.antes}</span>
                              <ArrowRight className="h-3 w-3 text-brand-red shrink-0 mt-0.5" />
                              <span className="font-medium text-emerald-700 dark:text-emerald-400">{c.despues}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">— revisar a mano —</span>
                      )}
                    </td>
                  </tr>
                )
              })}
              {visibles.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-2 py-8 text-center text-muted-foreground">
                    No hay hallazgos con estos filtros.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="p-3 border-t flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 text-xs">
            <Button variant="outline" size="sm" disabled={paginaSegura === 0} onClick={() => setPagina(paginaSegura - 1)}>
              ←
            </Button>
            <span className="text-muted-foreground px-1">
              {paginaSegura + 1} / {totalPaginas}
            </span>
            <Button variant="outline" size="sm" disabled={paginaSegura >= totalPaginas - 1} onClick={() => setPagina(paginaSegura + 1)}>
              →
            </Button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {construirCorrecciones().length} corrección{construirCorrecciones().length === 1 ? '' : 'es'} a aplicar
            </span>
            <Button
              className="bg-brand-red hover:bg-brand-red-hover"
              disabled={aplicando || corregiblesSeleccionadas.length === 0}
              onClick={() => void aplicar()}
            >
              {aplicando ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Aplicando…
                </>
              ) : (
                <>
                  <Check className="h-4 w-4 mr-2" /> Aplicar {corregiblesSeleccionadas.length} correccion{corregiblesSeleccionadas.length === 1 ? '' : 'es'}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
