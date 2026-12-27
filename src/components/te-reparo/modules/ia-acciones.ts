'use client'
// Catálogo de acciones del chat IA para la UI (§4 del plan). Se duplica del
// servidor (src/lib/ia/chat.ts) a propósito: la UI no debe importar código
// de servidor (Prisma/crypto). `disponible` se irá activando por fase
// (F3 reportes, F4 importar, F5 auditoría); mientras tanto los chips se
// muestran deshabilitados como adelanto.
export const ACCIONES_UI = [
  {
    tipo: 'REPORTE',
    emoji: '📊',
    titulo: 'Reportes',
    descripcion: 'Informes de ventas e inventario redactados por la IA',
    disponible: false,
    mensajeDisparo: 'Quiero generar un informe',
  },
  {
    tipo: 'IMPORTAR',
    emoji: '📥',
    titulo: 'Importar',
    descripcion: 'Carga masiva de productos desde Excel/CSV',
    disponible: false,
    mensajeDisparo: 'Quiero importar productos',
  },
  {
    tipo: 'AUDITORIA',
    emoji: '🧹',
    titulo: 'Auditoría',
    descripcion: 'Análisis de inconsistencias del inventario',
    disponible: false,
    mensajeDisparo: 'Quiero auditar el inventario',
  },
] as const
