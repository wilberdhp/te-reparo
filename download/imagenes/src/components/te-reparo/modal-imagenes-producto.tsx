'use client'
import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Loader2, ImageIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cargarImagenes, urlOptimizada } from '@/lib/imagenes'

interface Props {
  abierta: boolean
  onCerrar: () => void
  producto: { id: string; nombre: string } | null
}

/**
 * Modal que MUESTRA las imágenes de un producto (POS e inventario). Se abre
 * al pulsar el botón de imágenes de un producto y SOLO entonces se piden al
 * servidor (GET /api/productos/imagenes): el listado de productos nunca
 * carga imágenes con la lista (requisito: verlas al hacer click).
 */
export function ModalImagenesProducto({ abierta, onCerrar, producto }: Props) {
  const [imagenes, setImagenes] = useState<string[]>([])
  const [cargando, setCargando] = useState(false)

  useEffect(() => {
    if (!abierta || !producto) return
    setCargando(true)
    setImagenes([])
    cargarImagenes(producto.id)
      .then((lista) => setImagenes(lista.map((i) => i.url)))
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Error al cargar las imágenes'))
      .finally(() => setCargando(false))
  }, [abierta, producto])

  return (
    <Dialog open={abierta} onOpenChange={(abierto) => !abierto && onCerrar()}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Imágenes · {producto?.nombre}</DialogTitle>
          <DialogDescription>
            {cargando
              ? 'Cargando…'
              : imagenes.length === 0
                ? 'Este producto todavía no tiene imágenes.'
                : `${imagenes.length} ${imagenes.length === 1 ? 'imagen' : 'imágenes'} — toque una para verla en grande.`}
          </DialogDescription>
        </DialogHeader>

        {cargando ? (
          <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground" role="status">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Cargando imágenes…
          </div>
        ) : imagenes.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground">
            <ImageIcon className="h-10 w-10 opacity-40" aria-hidden />
            <p className="text-sm">Sin imágenes. Puede agregarlas en Inventario → Editar producto.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {imagenes.map((url, i) => (
              <a
                key={url}
                href={urlOptimizada(url, 1200)}
                target="_blank"
                rel="noreferrer"
                className="block rounded-lg border overflow-hidden bg-muted hover:border-brand-red transition-colors"
                title={`Ver imagen ${i + 1} en grande`}
              >
                {/* Imagen de ImageKit (CDN): <img> con la URL optimizada
                    (WebP al vuelo, miniatura de 400 px; el enlace abre la
                    versión grande de 1200 px). */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={urlOptimizada(url, 400)}
                  alt={`Imagen ${i + 1} de ${producto?.nombre ?? 'producto'}`}
                  className="w-full h-36 object-cover"
                  loading="lazy"
                />
              </a>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
