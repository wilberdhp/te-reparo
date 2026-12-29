// Prueba rápida de las 5 plantillas de reportes (F3) contra la BD local.
// Verifica: groupBy con filtros de relación, SQL crudo del stock muerto,
// digest completo por plantilla. No toca la IA (solo agregados).
import { calcularReporte, PLANTILLAS_REPORTE, validarPeriodo, type ContextoReporte } from '../src/lib/ia/reportes'
import { db } from '../src/lib/db'
import { ventanaDia } from '../src/lib/fecha'

async function main() {
  const taller = await db.taller.findFirst({ where: { nombre: { contains: 'República' } } })
  const { desde, hasta } = validarPeriodo('2026-11-01', '2026-12-31')

  for (const plantilla of PLANTILLAS_REPORTE) {
    for (const alcance of [taller?.id ?? null, null]) {
      const ctx: ContextoReporte = {
        plantilla: plantilla.id,
        desde,
        hasta,
        tallerId: alcance,
        nombreTaller: alcance ? (taller?.nombre ?? 'taller') : 'todos los talleres',
      }
      const r = await calcularReporte(ctx)
      const lineas = r.digest.split('\n')
      console.log(`\n=== ${plantilla.id} · ${ctx.nombreTaller} · ${lineas.length} líneas de digest ===`)
      console.log(lineas.slice(0, 7).join('\n'))
      JSON.stringify(r.datos) // debe serializar sin error
    }
  }

  // La ventana civil debe cruzar la medianoche de la zona del negocio.
  const v = ventanaDia('2026-12-30')
  console.log('\nventanaDia 2026-12-30 →', v.inicio.toISOString(), '→', v.fin.toISOString())
  await db.$disconnect()
}

main().catch((e) => {
  console.error('FALLO:', e)
  process.exit(1)
})
