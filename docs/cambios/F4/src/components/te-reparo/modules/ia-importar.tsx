'use client'
// Módulo IA · F4 — acción 📥 Importar: tarjeta del chat + previsualización.
//
// TarjetaImportar (burbuja del chat):
//  · ENTRADA: adjuntar .xlsx/.csv/.txt (≤10 MB) o pegar texto.
//  · MAPEO: la estructura que entendió la IA, EDITABLE (campo por columna,
//    fila de encabezados, filas a ignorar) + muestra + estimación de costo
//    (§8.3: confirmar antes de gastar).
//  · PROCESANDO: streaming NDJSON con progreso por chunk de 50 filas,
//    cancelable.
//  · REVISION → PrevisualizacionImportacion (pantalla completa, no en el
//    chat, plan §8.2 etapa 6) · CONFIRMADO · FALLO.
//
// PrevisualizacionImportacion: tabla paginada del lado del servidor con
// filtro por estado y búsqueda, edición in situ, casillas incluir/excluir,
// campos completados por IA marcados con punto + tooltip, avisos de precio
// anómalo, diff lado a lado con el existente, CSV de errores y confirmación.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import {
  AlertTriangle, Check, Download, FileSpreadsheet, Loader2, Pencil, Sparkles, Upload, X,
} from 'lucide-react'
import { api, descargar } from '@/lib/api-client'
import { TIPOS_PRODUCTO, MONEDAS, TIPOS_PAGO_OPERARIO, TIPO_PRODUCTO_LABEL } from '@/lib/constantes'

// ============================================================
// Tipos compartidos con la API
// ============================================================

interface MapeoUI {
  letra: string
  titulo: string | null
  campo: string
  confianza?: number
}

interface EstructuraUI {
  filaEncabezados: number
  columnas: MapeoUI[]
  filasIgnorar: number[]
  notas?: string
}

interface HojaAnalizada {
  nombre: string
  totalFilas: number
  estructura: EstructuraUI
  muestra: string[][]
  tieneNombre: boolean
  estimacion: { chunks: number; tokensIn: number; tokensOut: number }
}

interface Analisis {
  origen: string
  avisos: string[]
  iaOk: boolean
  iaNota: string | null
  chunk: number
  hojas: HojaAnalizada[]
  ambigua?: boolean
  pregunta?: string
}

export interface ResumenImportacion {
  total: number
  nuevos: number
  actualizan: number
  duplicados: number
  errores: number
  incluidas: number
  conIa: number
  llamadas?: number
  tokensIn?: number
  tokensOut?: number
  creados?: number
  actualizados?: number
  omitidos?: number
}

interface DatosFilaUI {
  nombre: string
  codigoInterno: string | null
  codigoBarras: string | null
  categoria: string | null
  tipo: string | null
  cantidad: number | null
  costo: number | null
  precio: number | null
  moneda: string | null
  unidad: string | null
  stockMinimo: number | null
  pagoOperarioTipo: string | null
  pagoOperarioValor: number | null
  garantiaDias: number | null
  presentes: string[]
  avisos: string[]
}

interface FilaUI {
  id: string
  numero: number
  estado: 'NUEVO' | 'ACTUALIZA' | 'DUPLICADO' | 'ERROR'
  productoId: string | null
  confianza: number | null
  incluida: boolean
  error: string | null
  datos: DatosFilaUI
  camposIa: Record<string, number> | null
  origen: Record<string, string | null> | null
  existente: { nombre: string; precio: number; moneda: string; cantidad: number; categoria: string } | null
}

/** Campos editables + etiquetas (orden del formulario de edición). */
const CAMPOS_EDITABLES: Array<{ campo: keyof DatosFilaUI; etiqueta: string; tipo: 'texto' | 'numero' | 'select'; opciones?: readonly string[] }> = [
  { campo: 'nombre', etiqueta: 'Nombre', tipo: 'texto' },
  { campo: 'codigoInterno', etiqueta: 'Código interno', tipo: 'texto' },
  { campo: 'codigoBarras', etiqueta: 'Código de barras', tipo: 'texto' },
  { campo: 'categoria', etiqueta: 'Categoría', tipo: 'texto' },
  { campo: 'tipo', etiqueta: 'Tipo', tipo: 'select', opciones: TIPOS_PRODUCTO },
  { campo: 'cantidad', etiqueta: 'Cantidad', tipo: 'numero' },
  { campo: 'unidad', etiqueta: 'Unidad', tipo: 'texto' },
  { campo: 'costo', etiqueta: 'Costo', tipo: 'numero' },
  { campo: 'precio', etiqueta: 'Precio', tipo: 'numero' },
  { campo: 'moneda', etiqueta: 'Moneda', tipo: 'select', opciones: MONEDAS },
  { campo: 'stockMinimo', etiqueta: 'Stock mínimo', tipo: 'numero' },
  { campo: 'garantiaDias', etiqueta: 'Garantía (días)', tipo: 'numero' },
  { campo: 'pagoOperarioTipo', etiqueta: 'Pago operario', tipo: 'select', opciones: TIPOS_PAGO_OPERARIO },
  { campo: 'pagoOperarioValor', etiqueta: 'Valor del pago', tipo: 'numero' },
]

const CAMPOS_MAPEO = [
  'ignorar', 'nombre', 'codigoInterno', 'codigoBarras', 'categoria', 'tipo', 'cantidad',
  'costo', 'precio', 'moneda', 'unidad', 'stockMinimo', 'pagoOperarioTipo', 'pagoOperarioValor', 'garantiaDias',
] as const

const ETIQUETA_CAMPO: Record<string, string> = {
  ignorar: '(ignorar)',
  nombre: 'Nombre',
  codigoInterno: 'Código interno',
  codigoBarras: 'Código de barras',
  categoria: 'Categoría',
  tipo: 'Tipo',
  cantidad: 'Cantidad',
  costo: 'Costo',
  precio: 'Precio',
  moneda: 'Moneda',
  unidad: 'Unidad',
  stockMinimo: 'Stock mínimo',
  pagoOperarioTipo: 'Pago oper. (tipo)',
  pagoOperarioValor: 'Pago oper. (valor)',
  garantiaDias: 'Garantía (días)',
}

export interface PayloadImportar {
  estado?: string
  parametros?: Record<string, string>
  loteId?: string
  origen?: string
  totalFilas?: number
  resumen?: ResumenImportacion
}

// ============================================================
// Tarjeta del chat
// ============================================================

export function TarjetaImportar({
  mensaje,
  tallerId,
  conversacionId,
  onRefrescarHistorial,
}: {
  mensaje: { payload?: PayloadImportar | null }
  tallerId: string | null | undefined
  conversacionId: string | null
  onRefrescarHistorial: () => void
}) {
  const payload = mensaje.payload ?? {}
  const [fase, setFase] = useState<string>(payload.estado ?? 'LISTA')
  const [modo, setModo] = useState<'archivo' | 'texto'>('archivo')
  const [archivo, setArchivo] = useState<File | null>(null)
  const [texto, setTexto] = useState('')
  const [analisis, setAnalisis] = useState<Analisis | null>(null)
  const [hojaIdx, setHojaIdx] = useState(0)
  const [estructura, setEstructura] = useState<EstructuraUI | null>(null)
  const [progreso, setProgreso] = useState({ chunk: 0, total: 0, filas: 0, nuevas: 0, actualizan: 0, duplicados: 0, errores: 0 })
  const [loteId, setLoteId] = useState<string | undefined>(payload.loteId)
  const [resumen, setResumen] = useState<ResumenImportacion | undefined>(payload.resumen)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [previewAbierto, setPreviewAbierto] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Prefill cuando el enrutador abre la acción con una lista en el mensaje.
  useEffect(() => {
    if (fase === 'LISTA' && payload.parametros?.texto) {
      setModo('texto')
      setTexto(payload.parametros.texto)
    }
  }, [])

  /** POST /analizar → estructura detectada (editable antes de procesar). */
  async function analizar() {
    if (!tallerId || ocupado) return
    if (modo === 'archivo' && !archivo) {
      toast.error('Elija el archivo .xlsx, .csv o .txt')
      return
    }
    if (modo === 'texto' && !texto.trim()) {
      toast.error('Pegue la lista de productos')
      return
    }
    setOcupado(true)
    setFase('ANALIZANDO')
    setError(null)
    try {
      const form = new FormData()
      form.set('tallerId', tallerId)
      if (modo === 'archivo') form.set('archivo', archivo!)
      else form.set('texto', texto)
      const res = await fetch('/api/ia/importar/analizar', { method: 'POST', body: form })
      const datos = await res.json()
      if (!res.ok) throw new Error(datos.error ?? `Error ${res.status}`)
      setAnalisis(datos as Analisis)
      setHojaIdx(0)
      setEstructura(structuredClone((datos as Analisis).hojas[0].estructura))
      setFase('MAPEO')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al analizar')
      setFase('FALLO')
    } finally {
      setOcupado(false)
    }
  }

  /** POST /procesar → streaming NDJSON por chunks de 50 filas. */
  async function procesar() {
    const hoja = analisis?.hojas[hojaIdx]
    if (!hoja || !estructura || !tallerId) return
    setOcupado(true)
    setFase('PROCESANDO')
    setError(null)
    setProgreso({ chunk: 0, total: hoja.estimacion.chunks, filas: 0, nuevas: 0, actualizan: 0, duplicados: 0, errores: 0 })
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const form = new FormData()
      form.set('tallerId', tallerId)
      if (modo === 'archivo') form.set('archivo', archivo!)
      else form.set('texto', texto)
      form.set('estructura', JSON.stringify(estructura))
      form.set('hoja', hoja.nombre)
      if (conversacionId) form.set('conversacionId', conversacionId)
      const res = await fetch('/api/ia/importar/procesar', { method: 'POST', body: form, signal: controller.signal })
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
          let ev: { tipo: string; estado?: string; loteId?: string; resumen?: ResumenImportacion; chunk?: number; chunksTotal?: number; filasHechas?: number; nuevas?: number; actualizan?: number; duplicados?: number; errores?: number; mensaje?: string }
          try {
            ev = JSON.parse(linea)
          } catch {
            continue
          }
          if (ev.tipo === 'meta') {
            setProgreso((p) => ({ ...p, total: ev.chunksTotal ?? p.total }))
          } else if (ev.tipo === 'progreso') {
            setProgreso({
              chunk: ev.chunk ?? 0,
              total: ev.chunksTotal ?? hoja.estimacion.chunks,
              filas: ev.filasHechas ?? 0,
              nuevas: ev.nuevas ?? 0,
              actualizan: ev.actualizan ?? 0,
              duplicados: ev.duplicados ?? 0,
              errores: ev.errores ?? 0,
            })
          } else if (ev.tipo === 'fin') {
            if (ev.estado === 'BORRADOR' && ev.loteId) {
              setLoteId(ev.loteId)
              setResumen(ev.resumen)
              setFase('REVISION')
              toast.success('Importación lista para revisar')
              onRefrescarHistorial()
            } else {
              setError(ev.estado === 'CANCELADO' ? 'Cancelada por usted' : 'El procesamiento quedó incompleto')
              setLoteId(ev.loteId)
              setResumen(ev.resumen)
              setFase('FALLO')
              onRefrescarHistorial()
            }
          }
        }
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        setError('Cancelada por usted')
      } else {
        setError(e instanceof Error ? e.message : 'Error al procesar')
      }
      setFase('FALLO')
    } finally {
      abortRef.current = null
      setOcupado(false)
    }
  }

  function alConfirmar(res: ResumenImportacion) {
    setResumen(res)
    setFase('CONFIRMADO')
    setPreviewAbierto(false)
    onRefrescarHistorial()
  }

  const pct = progreso.total > 0 ? Math.round((progreso.chunk / progreso.total) * 100) : 0

  return (
    <div className="space-y-2.5 w-full">
      <p className="font-semibold flex items-center gap-1.5">
        <span aria-hidden>📥</span> Importar productos
      </p>

      {/* ---- ENTRADA: archivo o texto ---- */}
      {fase === 'LISTA' && (
        <div className="space-y-2.5">
          <p className="text-xs text-muted-foreground">
            La IA interpreta el archivo (columnas, precios sucios, unidades), completa lo que falte mirando el
            catálogo y empareja cada fila con lo que ya existe. <strong>Nada se guarda sin su revisión.</strong>
          </p>
          <div className="flex gap-1.5">
            <Button type="button" size="sm" variant={modo === 'archivo' ? 'default' : 'outline'} onClick={() => setModo('archivo')}>
              <Upload className="h-3.5 w-3.5 mr-1" /> Archivo
            </Button>
            <Button type="button" size="sm" variant={modo === 'texto' ? 'default' : 'outline'} onClick={() => setModo('texto')}>
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> Pegar texto
            </Button>
          </div>
          {modo === 'archivo' ? (
            <div>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.csv,.txt"
                className="hidden"
                onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}
              />
              <Button type="button" variant="outline" size="sm" className="w-full justify-start text-left" onClick={() => fileRef.current?.click()}>
                <Upload className="h-4 w-4 mr-2 shrink-0" />
                {archivo ? `${archivo.name} (${(archivo.size / 1024).toFixed(0)} KB)` : 'Elegir .xlsx / .csv / .txt (máx. 10 MB, 10.000 filas)'}
              </Button>
            </div>
          ) : (
            <Textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={'Pegue la lista aquí, una fila por línea.\nEj: mica iphone 13, 5 usd, 10 unidades'}
              rows={5}
              className="bg-background text-sm"
              aria-label="Lista de productos pegada"
            />
          )}
          <Button type="button" className="w-full bg-brand-red hover:bg-brand-red-hover" disabled={ocupado} onClick={() => void analizar()}>
            {ocupado ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
            Analizar con IA
          </Button>
        </div>
      )}

      {fase === 'ANALIZANDO' && (
        <p className="text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Interpretando la estructura del archivo…
        </p>
      )}

      {/* ---- MAPEO: estructura detectada, editable ---- */}
      {fase === 'MAPEO' && analisis && estructura && (
        <MapeoEstructura
          analisis={analisis}
          hojaIdx={hojaIdx}
          estructura={estructura}
          setHojaIdx={(i) => {
            setHojaIdx(i)
            setEstructura(structuredClone(analisis.hojas[i].estructura))
          }}
          setEstructura={setEstructura}
          ocupado={ocupado}
          onProcesar={() => void procesar()}
          onCancelar={() => setFase('LISTA')}
        />
      )}

      {/* ---- PROCESANDO: progreso por chunk ---- */}
      {fase === 'PROCESANDO' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Procesando…
            </span>
            <span className="text-muted-foreground text-xs">
              bloque {progreso.chunk}/{progreso.total} · {progreso.filas} filas
            </span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-brand-red transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <Badge variant="secondary" className="font-normal">{progreso.nuevas} nuevos</Badge>
            <Badge variant="secondary" className="font-normal">{progreso.actualizan} actualizan</Badge>
            <Badge variant="secondary" className="font-normal">{progreso.duplicados} duplicados</Badge>
            <Badge variant="secondary" className="font-normal">{progreso.errores} errores</Badge>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => abortRef.current?.abort()}>
            <X className="h-3.5 w-3.5 mr-1" /> Cancelar
          </Button>
        </div>
      )}

      {/* ---- REVISION: abrir previsualización ---- */}
      {(fase === 'REVISION' || (fase === 'LISTA' && payload.estado === 'REVISION')) && loteId && (
        <div className="space-y-2">
          {resumen && <ResumenChips resumen={resumen} />}
          <p className="text-xs text-muted-foreground">
            Revise la tabla antes de confirmar: puede editar campos, excluir filas y descargar los errores.
          </p>
          <div className="flex gap-1.5 flex-wrap">
            <Button type="button" size="sm" className="bg-brand-red hover:bg-brand-red-hover" onClick={() => setPreviewAbierto(true)}>
              <Check className="h-3.5 w-3.5 mr-1" /> Revisar y confirmar
            </Button>
          </div>
          <PrevisualizacionImportacion
            loteId={loteId}
            conversacionId={conversacionId}
            abierto={previewAbierto}
            onCerrar={() => setPreviewAbierto(false)}
            onConfirmado={alConfirmar}
            onDescartada={() => {
              setPreviewAbierto(false)
              setFase('FALLO')
              setError('Lote descartado')
              onRefrescarHistorial()
            }}
          />
        </div>
      )}

      {/* ---- CONFIRMADO ---- */}
      {fase === 'CONFIRMADO' && resumen && (
        <div className="space-y-1.5">
          <Badge className="bg-emerald-600 font-normal">Confirmada</Badge>
          <p className="text-sm">
            Importados <strong>{resumen.creados ?? resumen.nuevos}</strong> nuevos, actualizados{' '}
            <strong>{resumen.actualizados ?? resumen.actualizan}</strong>, omitidos <strong>{resumen.omitidos ?? resumen.duplicados + resumen.errores}</strong>.
          </p>
          <p className="text-[11px] text-muted-foreground">El stock entró como movimientos ENTRADA («Importación masiva»): el inventario sigue cuadrando.</p>
        </div>
      )}

      {/* ---- FALLO ---- */}
      {fase === 'FALLO' && (
        <div className="space-y-2">
          <Badge variant="destructive" className="font-normal">No completada</Badge>
          {error && <p className="text-xs text-destructive">{error}</p>}
          {resumen && resumen.total > 0 && <ResumenChips resumen={resumen} />}
          <Button type="button" variant="outline" size="sm" onClick={() => setFase('LISTA')}>
            Empezar de nuevo
          </Button>
        </div>
      )}
    </div>
  )
}

/** Chips de totales por estado. */
function ResumenChips({ resumen }: { resumen: ResumenImportacion }) {
  return (
    <div className="flex flex-wrap gap-1.5 text-[11px]">
      <Badge variant="secondary" className="font-normal">{resumen.total} filas</Badge>
      <Badge className="bg-sky-600 font-normal">{resumen.nuevos} nuevos</Badge>
      <Badge className="bg-emerald-600 font-normal">{resumen.actualizan} actualizan</Badge>
      <Badge className="bg-amber-600 font-normal">{resumen.duplicados} duplicados</Badge>
      <Badge variant="destructive" className="font-normal">{resumen.errores} errores</Badge>
      {resumen.conIa > 0 && (
        <Badge variant="outline" className="font-normal gap-1">
          <Sparkles className="h-3 w-3" /> {resumen.conIa} con campos IA
        </Badge>
      )}
    </div>
  )
}

// ============================================================
// MAPEO de la estructura (confirmación/corrección, §8.2 etapa 2)
// ============================================================

function MapeoEstructura({
  analisis,
  hojaIdx,
  estructura,
  setHojaIdx,
  setEstructura,
  ocupado,
  onProcesar,
  onCancelar,
}: {
  analisis: Analisis
  hojaIdx: number
  estructura: EstructuraUI
  setHojaIdx: (i: number) => void
  setEstructura: (e: EstructuraUI) => void
  ocupado: boolean
  onProcesar: () => void
  onCancelar: () => void
}) {
  const hoja = analisis.hojas[hojaIdx]
  const tieneNombre = estructura.columnas.some((c) => c.campo === 'nombre')
  const filas = hoja.totalFilas
  const est = hoja.estimacion
  const indicesIgnorados = new Set(estructura.filasIgnorar)
  const maxFila = hoja.muestra.length

  return (
    <div className="space-y-2.5">
      {analisis.hojas.length > 1 && (
        <div className="space-y-1">
          <Label className="text-xs">Hoja del archivo</Label>
          <Select value={hoja.nombre} onValueChange={(v) => setHojaIdx(analisis.hojas.findIndex((h) => h.nombre === v))}>
            <SelectTrigger className="w-full bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {analisis.hojas.map((h) => (
                <SelectItem key={h.nombre} value={h.nombre}>
                  {h.nombre} — {h.totalFilas} filas
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {analisis.ambigua && analisis.pregunta && (
        <p className="text-xs text-amber-600 dark:text-amber-400 flex items-start gap-1.5">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" /> {analisis.pregunta}
        </p>
      )}
      {!analisis.iaOk && (
        <p className="text-xs text-muted-foreground">
          La IA no ayudó a interpretar ({analisis.iaNota ?? 'sin respuesta'}): el mapeo es heurístico — revíselo antes de continuar.
        </p>
      )}
      {analisis.avisos.map((a) => (
        <p key={a} className="text-[11px] text-muted-foreground">⚠ {a}</p>
      ))}

      {/* Fila de encabezados */}
      <div className="flex items-center justify-between rounded-lg border bg-background/60 px-3 py-2">
        <div>
          <p className="text-xs font-medium">Fila de encabezados</p>
          <p className="text-[11px] text-muted-foreground">Primera fila con títulos de columna</p>
        </div>
        <Select
          value={String(estructura.filaEncabezados)}
          onValueChange={(v) => setEstructura({ ...estructura, filaEncabezados: Number(v) })}
        >
          <SelectTrigger className="w-[130px] bg-background" aria-label="Fila de encabezados">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="-1">Sin encabezados</SelectItem>
            {Array.from({ length: Math.max(1, maxFila) }, (_, i) => (
              <SelectItem key={i} value={String(i)}>
                Fila {i + 1} del archivo
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Mapeo columna → campo */}
      <div className="space-y-1.5">
        <Label className="text-xs">Qué significa cada columna</Label>
        <div className="grid gap-1.5">
          {estructura.columnas.map((col, i) => (
            <div key={col.letra} className="flex items-center gap-1.5">
              <span className="w-6 h-7 shrink-0 rounded bg-muted flex items-center justify-center text-[11px] font-semibold" aria-label={`Columna ${col.letra}`}>
                {col.letra}
              </span>
              <span className="flex-1 min-w-0 text-xs text-muted-foreground truncate" title={col.titulo ?? ''}>
                {col.titulo ?? '—'}
              </span>
              <Select
                value={col.campo}
                onValueChange={(v) => {
                  const columnas = [...estructura.columnas]
                  columnas[i] = { ...col, campo: v }
                  setEstructura({ ...estructura, columnas })
                }}
              >
                <SelectTrigger className="w-[160px] bg-background h-8 text-xs" aria-label={`Campo de la columna ${col.letra}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CAMPOS_MAPEO.map((c) => (
                    <SelectItem key={c} value={c}>
                      {ETIQUETA_CAMPO[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {col.confianza !== undefined && col.campo !== 'ignorar' && col.confianza < 0.5 && (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" aria-label="Confianza baja" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Filas a ignorar (títulos, totales, notas) */}
      {hoja.muestra.length > 0 && (
        <div className="space-y-1">
          <Label className="text-xs">Filas a ignorar (títulos, totales, notas)</Label>
          <div className="flex flex-wrap gap-1">
            {hoja.muestra.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() =>
                  setEstructura({
                    ...estructura,
                    filasIgnorar: indicesIgnorados.has(i)
                      ? estructura.filasIgnorar.filter((x) => x !== i)
                      : [...estructura.filasIgnorar, i].sort((a, b) => a - b),
                  })
                }
                className={`h-7 min-w-7 px-1.5 rounded text-[11px] border transition-colors ${
                  indicesIgnorados.has(i) ? 'bg-destructive/15 border-destructive/40 text-destructive' : 'bg-background hover:bg-accent'
                }`}
                aria-pressed={indicesIgnorados.has(i)}
                title={`Fila ${i + 1} del archivo`}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">Solo se listan las primeras {hoja.muestra.length} filas; si hay totales más abajo, esos datos se detectan al procesar.</p>
        </div>
      )}

      {/* Muestra */}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="bg-muted/60">
              {estructura.columnas.map((c) => (
                <th key={c.letra} className="px-2 py-1 text-left font-semibold whitespace-nowrap">
                  {c.letra} · {ETIQUETA_CAMPO[c.campo]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hoja.muestra.map((fila, i) => (
              <tr key={i} className={`border-t ${indicesIgnorados.has(i) || i <= estructura.filaEncabezados ? 'opacity-40 line-through' : ''}`}>
                {estructura.columnas.map((c, j) => (
                  <td key={c.letra} className="px-2 py-1 max-w-[160px] truncate" title={fila[j] ?? ''}>
                    {fila[j] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Estimación + acciones */}
      <div className="rounded-lg border bg-background/60 px-3 py-2 space-y-1">
        <p className="text-xs">
          <strong>{filas.toLocaleString('es')} filas</strong> → {est.chunks} llamada{est.chunks === 1 ? '' : 's'} a la IA ≈{' '}
          {(est.tokensIn / 1000).toFixed(0)}K tokens de entrada + {(est.tokensOut / 1000).toFixed(0)}K de salida
          <span className="text-muted-foreground"> (del orden de centavos a $0,20 con un modelo económico)</span>.
        </p>
        <p className="text-[11px] text-muted-foreground">La cantidad del archivo se registrará como ENTRADA de stock (se suma a la existente).</p>
      </div>
      <div className="flex gap-1.5">
        <Button type="button" variant="outline" size="sm" onClick={onCancelar} disabled={ocupado}>
          Cancelar
        </Button>
        <Button type="button" size="sm" className="flex-1 bg-brand-red hover:bg-brand-red-hover" disabled={ocupado || !tieneNombre} onClick={onProcesar} title={tieneNombre ? undefined : 'Elija qué columna es el nombre'}>
          {ocupado ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
          Procesar {filas.toLocaleString('es')} filas
        </Button>
      </div>
      {!tieneNombre && (
        <p className="text-[11px] text-destructive">Falta la columna de nombre: elija en el mapeo qué columna trae el nombre del producto.</p>
      )}
    </div>
  )
}

// ============================================================
// PREVISUALIZACIÓN a pantalla completa (§8.2 etapa 6)
// ============================================================

export function PrevisualizacionImportacion({
  loteId,
  conversacionId,
  abierto,
  onCerrar,
  onConfirmado,
  onDescartada,
}: {
  loteId: string
  conversacionId: string | null
  abierto: boolean
  onCerrar: () => void
  onConfirmado: (resumen: ResumenImportacion) => void
  onDescartada: () => void
}) {
  const [totales, setTotales] = useState<Record<string, number> | null>(null)
  const [filas, setFilas] = useState<FilaUI[]>([])
  const [filtro, setFiltro] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [cargando, setCargando] = useState(false)
  const [editando, setEditando] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [dialogoConfirmar, setDialogoConfirmar] = useState(false)
  const [descartando, setDescartando] = useState(false)

  const cargar = useCallback(
    async (p = 1, f = filtro, busq = q) => {
      setCargando(true)
      try {
        const params = new URLSearchParams({ page: String(p), limit: '50' })
        if (f) params.set('estado', f)
        if (busq.trim()) params.set('q', busq.trim())
        const res = await api.get<{ filas: FilaUI[]; totales: Record<string, number>; totalPages?: number }>(
          `/api/ia/importar/${loteId}/filas?${params.toString()}`
        )
        setFilas(res.filas)
        setTotales(res.totales)
        setTotalPages(res.totalPages ?? 1)
        setPage(p)
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Error al cargar las filas')
      } finally {
        setCargando(false)
      }
    },
    [loteId, filtro, q]
  )

  useEffect(() => {
    if (abierto) void cargar(1)
  }, [abierto, cargar])

  async function alternarIncluida(fila: FilaUI) {
    try {
      await api.patch(`/api/ia/importar/${loteId}/filas`, { filaId: fila.id, incluida: !fila.incluida })
      setFilas((fs) => fs.map((f) => (f.id === fila.id ? { ...f, incluida: !fila.incluida } : f)))
      setTotales((t) => (t ? { ...t, incluidas: t.incluidas + (fila.incluida ? -1 : 1) } : t))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo cambiar')
    }
  }

  async function descartar() {
    setDescartando(true)
    try {
      await api.post(`/api/ia/importar/${loteId}`)
      toast.success('Lote descartado')
      onDescartada()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al descartar')
    } finally {
      setDescartando(false)
    }
  }

  async function confirmar() {
    setConfirmando(true)
    try {
      const res = await api.post<{ resumen: ResumenImportacion }>(`/api/ia/importar/${loteId}/confirmar`, {
        ...(conversacionId ? { conversacionId } : {}),
      })
      toast.success(`Importación confirmada: ${res.resumen.creados} nuevos, ${res.resumen.actualizados} actualizados`)
      onConfirmado(res.resumen)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al confirmar')
    } finally {
      setConfirmando(false)
      setDialogoConfirmar(false)
    }
  }

  const incluidas = totales?.incluidas ?? 0
  const errores = totales?.ERROR ?? 0
  const filtros: Array<{ id: string; etiqueta: string; n: number }> = [
    { id: '', etiqueta: 'Todas', n: (totales?.NUEVO ?? 0) + (totales?.ACTUALIZA ?? 0) + (totales?.DUPLICADO ?? 0) + errores },
    { id: 'NUEVO', etiqueta: 'Nuevos', n: totales?.NUEVO ?? 0 },
    { id: 'ACTUALIZA', etiqueta: 'Actualizan', n: totales?.ACTUALIZA ?? 0 },
    { id: 'DUPLICADO', etiqueta: 'Duplicados', n: totales?.DUPLICADO ?? 0 },
    { id: 'ERROR', etiqueta: 'Errores', n: errores },
  ]

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent aria-describedby={undefined} className="max-w-[1400px] w-[97vw] h-[94vh] flex flex-col p-0 gap-0">
        <DialogHeader className="px-4 py-3 border-b shrink-0">
          <DialogTitle className="text-base flex flex-wrap items-center gap-2">
            <span aria-hidden>📥</span> Previsualización de la importación
            {totales && (
              <span className="text-xs font-normal text-muted-foreground">
                {filtros[0].n} filas · {incluidas} incluidas
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        {/* Barra: filtros + búsqueda + acciones */}
        <div className="px-4 py-2 border-b flex flex-wrap items-center gap-1.5 shrink-0">
          {filtros.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFiltro(f.id)
                void cargar(1, f.id)
              }}
              className={`h-7 px-2.5 rounded-full text-xs border transition-colors ${
                filtro === f.id ? 'bg-brand-red text-white border-brand-red' : 'bg-background hover:bg-accent'
              }`}
            >
              {f.etiqueta} ({f.n})
            </button>
          ))}
          <div className="flex-1" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setPage(1)
                void cargar(1, filtro)
              }
            }}
            placeholder="Buscar nombre o código…"
            className="w-52 h-8 bg-background"
            aria-label="Buscar en las filas"
          />
          {errores > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void descargar(`/api/ia/importar/${loteId}/filas?estado=ERROR&formato=csv`, `errores-importacion.csv`)}
            >
              <Download className="h-3.5 w-3.5 mr-1" /> Errores CSV
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" disabled={descartando} onClick={() => void descartar()}>
            Descartar lote
          </Button>
        </div>

        {/* Tabla */}
        <div className="flex-1 overflow-auto px-4 py-2">
          {cargando && filas.length === 0 ? (
            <p className="text-sm text-muted-foreground flex items-center gap-2 py-8 justify-center">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando filas…
            </p>
          ) : filas.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">No hay filas con este filtro.</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-background z-10">
                <tr className="border-b text-left">
                  <th className="py-1.5 pr-1 w-8" aria-label="Incluir">✓</th>
                  <th className="py-1.5 px-1 w-12">Fila</th>
                  <th className="py-1.5 px-1 w-20">Estado</th>
                  <th className="py-1.5 px-1">Nombre</th>
                  <th className="py-1.5 px-1 w-24">Código</th>
                  <th className="py-1.5 px-1 w-32">Categoría</th>
                  <th className="py-1.5 px-1 w-16">Cant.</th>
                  <th className="py-1.5 px-1 w-20">Costo</th>
                  <th className="py-1.5 px-1 w-24">Precio</th>
                  <th className="py-1.5 px-1 w-10" aria-label="Avisos">!</th>
                  <th className="py-1.5 px-1 w-10" aria-label="Editar" />
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <FilaPreview key={f.id} fila={f} onAlternar={() => void alternarIncluida(f)} onEditar={() => setEditando(editando === f.id ? null : f.id)}>
                    {editando === f.id && (
                      <EditorFila
                        fila={f}
                        onGuardado={() => {
                          setEditando(null)
                          void cargar(page)
                        }}
                        onCancelar={() => setEditando(null)}
                        loteId={loteId}
                      />
                    )}
                  </FilaPreview>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pie: paginación + confirmación */}
        <div className="px-4 py-3 border-t flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 text-xs">
            <Button type="button" variant="outline" size="sm" disabled={page <= 1 || cargando} onClick={() => void cargar(page - 1)}>
              ‹
            </Button>
            <span className="px-2 text-muted-foreground">
              pág. {page} de {totalPages}
            </span>
            <Button type="button" variant="outline" size="sm" disabled={page >= totalPages || cargando} onClick={() => void cargar(page + 1)}>
              ›
            </Button>
          </div>
          <div className="flex-1" />
          <p className="text-xs text-muted-foreground">
            Se importarán <strong>{incluidas}</strong> fila{incluidas === 1 ? '' : 's'}
            {totales && <> ({totales.NUEVO ?? 0} nuevas + {totales.ACTUALIZA ?? 0} actualizaciones)</>}
          </p>
          <Button type="button" className="bg-brand-red hover:bg-brand-red-hover" disabled={incluidas === 0 || confirmando} onClick={() => setDialogoConfirmar(true)}>
            {confirmando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Check className="h-4 w-4 mr-2" />}
            Importar {incluidas} producto{incluidas === 1 ? '' : 's'}
          </Button>
        </div>

        {/* Confirmación final */}
        <Dialog open={dialogoConfirmar} onOpenChange={setDialogoConfirmar}>
          <DialogContent aria-describedby={undefined} className="max-w-md">
            <DialogHeader>
              <DialogTitle>¿Confirmar la importación?</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Se crearán/actualizarán <strong>{incluidas}</strong> productos y el stock se registrará como movimientos ENTRADA.
              Esta acción queda en la auditoría y no se puede deshacer con un clic (los cambios se corrigen en Inventario).
            </p>
            <div className="flex gap-2 justify-end pt-2">
              <Button variant="outline" onClick={() => setDialogoConfirmar(false)} disabled={confirmando}>
                Volver
              </Button>
              <Button className="bg-brand-red hover:bg-brand-red-hover" disabled={confirmando} onClick={() => void confirmar()}>
                {confirmando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Check className="h-4 w-4 mr-2" />}
                Importar ahora
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  )
}

/** Una fila de la tabla + contenido expandible (editor / diff con el existente). */
function FilaPreview({
  fila,
  onAlternar,
  onEditar,
  children,
}: {
  fila: FilaUI
  onAlternar: () => void
  onEditar: () => void
  children?: React.ReactNode
}) {
  const d = fila.datos
  const colorEstado =
    fila.estado === 'NUEVO'
      ? 'bg-sky-600'
      : fila.estado === 'ACTUALIZA'
        ? 'bg-emerald-600'
        : fila.estado === 'DUPLICADO'
          ? 'bg-amber-600'
          : 'bg-destructive'
  return (
    <>
      <tr className={`border-b hover:bg-accent/40 ${fila.incluida ? '' : 'opacity-55'}`}>
        <td className="py-1.5 pr-1">
          <Checkbox checked={fila.incluida} onCheckedChange={onAlternar} aria-label={`Incluir fila ${fila.numero}`} disabled={fila.estado === 'ERROR' && !fila.incluida} />
        </td>
        <td className="py-1.5 px-1 text-muted-foreground">{fila.numero}</td>
        <td className="py-1.5 px-1">
          <Badge className={`${colorEstado} font-normal`}>
            {fila.estado === 'ACTUALIZA' ? 'ACTUALIZA' : fila.estado === 'NUEVO' ? 'NUEVO' : fila.estado === 'DUPLICADO' ? 'DUP.' : 'ERROR'}
          </Badge>
        </td>
        <td className="py-1.5 px-1">
          <span className="flex items-center gap-1">
            <span className="truncate max-w-[280px]" title={d.nombre}>
              {d.nombre || <em className="text-destructive">(sin nombre)</em>}
            </span>
            {fila.camposIa && Object.keys(fila.camposIa).length > 0 && (
              <Sparkles className="h-3 w-3 text-violet-500 shrink-0" aria-label="Con campos completados por la IA" />
            )}
          </span>
        </td>
        <td className="py-1.5 px-1 text-muted-foreground truncate" title={d.codigoInterno ?? ''}>
          {d.codigoInterno ?? <em>(automático)</em>}
        </td>
        <td className="py-1.5 px-1 truncate" title={d.categoria ?? ''}>{d.categoria ?? '—'}</td>
        <td className="py-1.5 px-1 text-right">{d.cantidad ?? '—'}</td>
        <td className="py-1.5 px-1 text-right">{d.costo ?? '—'}</td>
        <td className="py-1.5 px-1 text-right">
          {d.precio ?? '—'} {d.moneda ?? ''}
        </td>
        <td className="py-1.5 px-1 text-center">
          {(d.avisos.length > 0 || fila.error) && (
            <span title={[fila.error, ...d.avisos].filter(Boolean).join('\n')} className="cursor-help">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500 inline" />
            </span>
          )}
        </td>
        <td className="py-1.5 px-1">
          <Button type="button" variant="ghost" size="icon" className="h-6 w-6" onClick={onEditar} aria-label={`Editar fila ${fila.numero}`}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        </td>
      </tr>
      {children}
      {fila.existente && fila.estado !== 'NUEVO' && (
        <tr className="border-b bg-muted/30 text-[11px]">
          <td colSpan={11} className="px-4 py-1 text-muted-foreground">
            Existente: <strong>{fila.existente.nombre}</strong> · {fila.existente.categoria} · {fila.existente.precio} {fila.existente.moneda} · stock {fila.existente.cantidad}
            {fila.confianza !== null && fila.confianza < 1 ? ` · parecido al ${Math.round(fila.confianza * 100)}%` : ' · emparejado por código'}
          </td>
        </tr>
      )}
    </>
  )
}

/** Editor in situ de una fila (PATCH con revalidación en servidor). */
function EditorFila({
  fila,
  loteId,
  onGuardado,
  onCancelar,
}: {
  fila: FilaUI
  loteId: string
  onGuardado: () => void
  onCancelar: () => void
}) {
  const [valores, setValores] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {}
    for (const { campo } of CAMPOS_EDITABLES) {
      const raw = (fila.datos as unknown as Record<string, unknown>)[campo]
      v[campo] = raw === null || raw === undefined ? '' : String(raw)
    }
    return v
  })
  const [guardando, setGuardando] = useState(false)

  async function guardar() {
    setGuardando(true)
    try {
      const datos: Record<string, string | number | null> = {}
      for (const { campo, tipo } of CAMPOS_EDITABLES) {
        const bruto = valores[campo]?.trim() ?? ''
        if (bruto === '') {
          if (campo === 'nombre') continue // no borrar el nombre
          datos[campo] = null
        } else if (tipo === 'numero') {
          const n = Number(bruto.replace(',', '.'))
          if (!Number.isFinite(n) || n < 0) throw new Error(`Valor inválido en ${campo}: ${bruto}`)
          datos[campo] = campo === 'cantidad' || campo === 'stockMinimo' || campo === 'garantiaDias' ? Math.trunc(n) : n
        } else {
          datos[campo] = bruto
        }
      }
      await api.patch(`/api/ia/importar/${loteId}/filas`, { filaId: fila.id, datos })
      toast.success(`Fila ${fila.numero} actualizada`)
      onGuardado()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <tr className="border-b bg-muted/20">
      <td colSpan={11} className="px-4 py-3">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {CAMPOS_EDITABLES.map(({ campo, etiqueta, tipo, opciones }) => (
            <div key={campo} className="space-y-1">
              <Label className="text-[11px] flex items-center gap-1">
                {etiqueta}
                {fila.camposIa?.[campo] !== undefined && (
                  <span title={`Completado/normalizado por la IA (confianza ${Math.round(fila.camposIa[campo] * 100)}%)`}>
                    <Sparkles className="h-3 w-3 text-violet-500" aria-hidden />
                  </span>
                )}
              </Label>
              {tipo === 'select' ? (
                <Select value={valores[campo] || undefined} onValueChange={(v) => setValores((s) => ({ ...s, [campo]: v }))}>
                  <SelectTrigger className="h-8 bg-background text-xs">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {campo === 'tipo' && <SelectItem value="VENTA">Producto (venta)</SelectItem>}
                    {(opciones ?? []).map((o) => (
                      <SelectItem key={o} value={o}>
                        {campo === 'tipo' ? (TIPO_PRODUCTO_LABEL[o] ?? o) : o}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  value={valores[campo]}
                  onChange={(e) => setValores((s) => ({ ...s, [campo]: e.target.value }))}
                  inputMode={tipo === 'numero' ? 'decimal' : 'text'}
                  className="h-8 bg-background text-xs"
                  aria-label={etiqueta}
                />
              )}
            </div>
          ))}
        </div>
        <div className="flex gap-1.5 pt-2 justify-end">
          <Button type="button" variant="outline" size="sm" onClick={onCancelar} disabled={guardando}>
            Cancelar
          </Button>
          <Button type="button" size="sm" className="bg-brand-red hover:bg-brand-red-hover" onClick={() => void guardar()} disabled={guardando}>
            {guardando ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Check className="h-3.5 w-3.5 mr-1" />} Guardar fila {fila.numero}
          </Button>
        </div>
      </td>
    </tr>
  )
}
