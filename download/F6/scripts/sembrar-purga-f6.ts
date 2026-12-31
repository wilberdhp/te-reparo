// Semilla F6: una conversación vieja (40 días sin actividad) para probar la
// purga. Idempotente y determinista: primero limpia las conversaciones con
// más de 30 días (las de pruebas anteriores incluidas) y las suyas propias,
// y deja EXACTAMENTE UNA con su mensaje. Imprime SOLO "PURGA_ID=<cuid>"
// en stdout (los logs de Prisma se silencian con --quiet de este script no
// siendo posible: se filtran desde verificar-f6.sh).
import { db } from '../src/lib/db'

const LIMPIAR = 30

async function main(): Promise<void> {
  const cutoff = new Date(Date.now() - LIMPIAR * 24 * 60 * 60 * 1000)
  // Limpieza: cualquier conversación vieja previa (pruebas repetidas).
  await db.aiMensaje.deleteMany({ where: { conversacion: { updatedAt: { lt: cutoff } } } })
  await db.aiConversacion.deleteMany({ where: { updatedAt: { lt: cutoff } } })

  const usuario = await db.usuario.findFirstOrThrow({ where: { username: 'Ranset' } })
  const vieja = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)
  const c = await db.aiConversacion.create({
    data: { usuarioId: usuario.id, titulo: 'F6 vieja para purga', createdAt: vieja, updatedAt: vieja },
  })
  await db.aiMensaje.create({ data: { conversacionId: c.id, rol: 'USER', contenido: 'hola' } })
  console.log(`PURGA_ID=${c.id}`)
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(1)
  })
