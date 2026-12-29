# Informe de pruebas — Te Reparo (13/11/2026)

QA funcional completo de la aplicación con los datos reales (2 talleres, 6 usuarios, 1.375 productos) iniciando sesión con los distintos roles.

## Resultado general: ✅ Aprobada con 2 correcciones aplicadas

| Módulo | Pruebas | Resultado |
|---|---|---|
| Login | 6 usuarios (Ranset/Raydel/Ransei admin, VendedorRepublica, VendedorLaCaridad, VendedorEnLinea), contraseña errónea (401), payload inválido (400), usuario inactivo (401) | ✅ |
| POS | Venta mostrador pago mixto Efectivo USD + Transferencia CUP (V000010, total 20.400 con tasa 440), venta con clienta creada desde el POS (V000011), asignación de operario a servicios, vendedor fijo a su taller, vendedor en línea eligiendo taller, stock descontado y producto agotado deshabilitado | ✅ |
| Inventario | Crear producto (código autogenerado T91-000001), editar precio, entrada +10 con costo, ajuste −2 (solo ADMIN: vendedor recibe 403), baja por defectuoso, historial de movimientos, filtro stock bajo (25 productos), búsqueda, paginación (55 páginas) | ✅ |
| Transferencias | 3 unidades República → La Caridad: movimientos TRANSFERENCIA_SALIDA/ENTRADA, producto creado en destino con su precio, venta posterior en La Caridad (V000014) | ✅ |
| Ventas | Listado por taller, detalle con tasas snapshot y pagos, export CSV (`?export=csv`) | ✅ |
| Devoluciones | Parcial (D000001: 1 de 3 covers, estado DEVUELTA_PARCIAL, movimiento DEVOLUCION_DEFECTUOSO) y total post-cierre (D000002: ajuste −2.200 a Juan en la liquidación del día siguiente, según diseño) | ✅ |
| Garantías | Reclamo REPARACIÓN sobre AIRPODS (30 días) desde la fila de la venta; listado con vencimiento | ✅ |
| Liquidaciones | Líneas al céntimo: base 28.800 (20.400+1.500+4.400+2.500), Javier regla grupal 28.800, Juan 50%×4.400=2.200, Lili (en línea) 40%×2.500=1.000, Milton fijo 2.000, admins 0%×28.800=0. Cierre con confirmación en 2 pasos, comprobantes C000001–C000008, comprobante imprimible con reparto equitativo de referencia | ✅ |
| Clientes | Alta desde POS, historial de compras, edición | ✅ |
| Configuración | Edición de taller, creación de usuario (con regla VENDEDOR→operario), plantillas (2), tasas, respaldo JSON | ✅ |
| Auditoría | 64 registros de las acciones, acceso denegado a VENDEDOR (403) | ✅ |
| Permisos | VENDEDOR pidiendo taller ajeno → forzado a su taller; crear usuarios → 403; logs → 403; VENDEDOR_ONLINE opera en cualquier taller | ✅ |

## Correcciones aplicadas en esta sesión

1. **Liquidaciones — fecha por defecto con zona horaria del navegador** (`src/components/te-reparo/modules/liquidaciones.tsx`): el selector de fecha usaba `new Date()` local; en un navegador fuera de la zona de Cuba abría el día equivocado y mostraba 0 ventas. Ahora usa `fechaCorta()` (zona del negocio, America/Havana), la misma con la que el servidor agrupa las ventas.
2. **Seed — usuarios VENDEDOR sin operario vinculado** (`prisma/seed.ts`): la app exige que todo usuario VENDEDOR tenga un operario enlazado (regla de /api/usuarios); el seed los dejaba en null. Ahora VendedorRepublica→Javier y VendedorLaCaridad→Ivan (también se actualizó la base de datos en caliente).

## Observaciones (comportamiento documentado, sin cambio)

- Una devolución del mismo día con ítem SIN operario no reduce la base de la regla grupal de vendedores (solo genera ajuste los ítems con operario). Es la interpretación del PRD implementada; revisar si el negocio prefiere descontar devoluciones del día de la base grupal.
- El movimiento AJUSTE solo está disponible por API (no hay botón en la UI de Inventario).
- Con `porcentajeAdmin > 0`, cada operario ADMIN enlazado al taller cobra el % completo (son 3 → 3×%). Hoy está en 0.

## Datos de prueba dejados en la base

Ventas V000010–V000014, devoluciones D000001/D000002, garantía G(AIRPODS), liquidación 12/11 CERRADA (comprobantes C000001–C000008), liquidación 13/11 ABIERTA con ajuste −2.200 (Juan), clienta María Pérez, producto CABLE USB-C A MICRO USB (PRUEBA QA) y usuario QATest inactivo. Scripts reproducibles en `scripts/qa-*.ts`.
