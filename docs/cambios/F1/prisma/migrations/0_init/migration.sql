-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Taller" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "direccion" TEXT NOT NULL,
    "telefono" TEXT NOT NULL,
    "logoUrl" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Taller_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Usuario" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "rol" TEXT NOT NULL,
    "tallerId" TEXT,
    "operarioId" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Operario" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "rama" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Operario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperarioTaller" (
    "operarioId" TEXT NOT NULL,
    "tallerId" TEXT NOT NULL,

    CONSTRAINT "OperarioTaller_pkey" PRIMARY KEY ("operarioId","tallerId")
);

-- CreateTable
CREATE TABLE "Producto" (
    "id" TEXT NOT NULL,
    "tallerId" TEXT NOT NULL,
    "codigoInterno" TEXT NOT NULL,
    "codigoBarras" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL DEFAULT 0,
    "costo" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "unidad" TEXT NOT NULL DEFAULT 'u',
    "stockMinimo" INTEGER NOT NULL DEFAULT 0,
    "precio" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "monedaPrecio" TEXT NOT NULL DEFAULT 'CUP',
    "pagoOperarioTipo" TEXT NOT NULL DEFAULT 'FIJO',
    "pagoOperarioValor" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "garantiaDias" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Producto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimientoInventario" (
    "id" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "costoUnitario" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "usuarioId" TEXT,
    "ventaId" TEXT,
    "transferenciaId" TEXT,
    "devolucionId" TEXT,
    "nota" TEXT,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimientoInventario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transferencia" (
    "id" TEXT NOT NULL,
    "tallerOrigenId" TEXT NOT NULL,
    "tallerDestinoId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "usuarioId" TEXT,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nota" TEXT,

    CONSTRAINT "Transferencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cliente" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "telefono" TEXT,
    "ci" TEXT,
    "fechaRegistro" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Venta" (
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "tallerId" TEXT NOT NULL,
    "clienteId" TEXT,
    "vendedorUsuarioId" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'COMPLETADA',
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "totalCUP" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "tasaUSDSnapshot" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "tasaEURSnapshot" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "ventaMostrador" BOOLEAN NOT NULL DEFAULT false,
    "plantillaId" TEXT,

    CONSTRAINT "Venta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VentaItem" (
    "id" TEXT NOT NULL,
    "ventaId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precioUnitario" DECIMAL(65,30) NOT NULL,
    "monedaPrecio" TEXT NOT NULL,
    "precioUnitarioCUP" DECIMAL(65,30) NOT NULL,
    "subtotalCUP" DECIMAL(65,30) NOT NULL,
    "operarioId" TEXT,
    "pagoOperarioTipoSnapshot" TEXT NOT NULL DEFAULT 'FIJO',
    "pagoOperarioValorSnapshot" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "garantiaDiasSnapshot" INTEGER NOT NULL DEFAULT 0,
    "cantidadDevuelta" INTEGER NOT NULL DEFAULT 0,
    "precioOriginal" DECIMAL(65,30),
    "precioEditado" BOOLEAN NOT NULL DEFAULT false,
    "costoAdicional" DECIMAL(65,30) DEFAULT 0,
    "descripcionAdicional" TEXT,

    CONSTRAINT "VentaItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PagoVenta" (
    "id" TEXT NOT NULL,
    "ventaId" TEXT NOT NULL,
    "metodo" TEXT NOT NULL,
    "moneda" TEXT NOT NULL,
    "monto" DECIMAL(65,30) NOT NULL,
    "tasaAplicada" DECIMAL(65,30) NOT NULL DEFAULT 1,
    "montoCUP" DECIMAL(65,30) NOT NULL,
    "referencia" TEXT,

    CONSTRAINT "PagoVenta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Devolucion" (
    "id" TEXT NOT NULL,
    "ventaId" TEXT NOT NULL,
    "usuarioId" TEXT,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "motivo" TEXT NOT NULL,
    "totalCUP" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "codigo" TEXT NOT NULL,

    CONSTRAINT "Devolucion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevolucionItem" (
    "id" TEXT NOT NULL,
    "devolucionId" TEXT NOT NULL,
    "ventaItemId" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "destino" TEXT NOT NULL DEFAULT 'DEFECTUOSO',

    CONSTRAINT "DevolucionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Garantia" (
    "id" TEXT NOT NULL,
    "ventaItemId" TEXT NOT NULL,
    "fechaReclamo" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "descripcion" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "movimientoInventarioId" TEXT,

    CONSTRAINT "Garantia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiquidacionOperario" (
    "id" TEXT NOT NULL,
    "tallerId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'ABIERTA',
    "totalCUP" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "cerradaPor" TEXT,
    "fechaCierre" TIMESTAMP(3),

    CONSTRAINT "LiquidacionOperario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiquidacionLinea" (
    "id" TEXT NOT NULL,
    "liquidacionId" TEXT NOT NULL,
    "operarioId" TEXT NOT NULL,
    "montoCUP" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "detalle" TEXT NOT NULL DEFAULT '{}',

    CONSTRAINT "LiquidacionLinea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PagoLiquidacion" (
    "id" TEXT NOT NULL,
    "liquidacionId" TEXT NOT NULL,
    "operarioId" TEXT NOT NULL,
    "montoCUP" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "fechaPago" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "comprobanteCodigo" TEXT NOT NULL,

    CONSTRAINT "PagoLiquidacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AjusteLiquidacion" (
    "id" TEXT NOT NULL,
    "liquidacionId" TEXT NOT NULL,
    "operarioId" TEXT NOT NULL,
    "montoCUP" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "motivo" TEXT NOT NULL,
    "devolucionId" TEXT,

    CONSTRAINT "AjusteLiquidacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TasaCambio" (
    "id" TEXT NOT NULL,
    "moneda" TEXT NOT NULL,
    "valorCUP" DECIMAL(65,30) NOT NULL,
    "fechaVigencia" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoPor" TEXT,

    CONSTRAINT "TasaCambio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT,
    "tallerId" TEXT,
    "accion" TEXT NOT NULL,
    "entidad" TEXT NOT NULL,
    "entidadId" TEXT,
    "datosAntes" TEXT,
    "datosDespues" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "resultado" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlantillaTicket" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "contenido" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlantillaTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ajuste" (
    "clave" TEXT NOT NULL,
    "valor" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ajuste_pkey" PRIMARY KEY ("clave")
);

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_username_key" ON "Usuario"("username");

-- CreateIndex
CREATE INDEX "OperarioTaller_tallerId_idx" ON "OperarioTaller"("tallerId");

-- CreateIndex
CREATE INDEX "Producto_tallerId_activo_idx" ON "Producto"("tallerId", "activo");

-- CreateIndex
CREATE INDEX "Producto_tallerId_categoria_idx" ON "Producto"("tallerId", "categoria");

-- CreateIndex
CREATE UNIQUE INDEX "Producto_tallerId_codigoInterno_key" ON "Producto"("tallerId", "codigoInterno");

-- CreateIndex
CREATE UNIQUE INDEX "Producto_tallerId_codigoBarras_key" ON "Producto"("tallerId", "codigoBarras");

-- CreateIndex
CREATE INDEX "MovimientoInventario_productoId_fecha_idx" ON "MovimientoInventario"("productoId", "fecha");

-- CreateIndex
CREATE INDEX "MovimientoInventario_ventaId_idx" ON "MovimientoInventario"("ventaId");

-- CreateIndex
CREATE INDEX "MovimientoInventario_transferenciaId_idx" ON "MovimientoInventario"("transferenciaId");

-- CreateIndex
CREATE INDEX "MovimientoInventario_devolucionId_idx" ON "MovimientoInventario"("devolucionId");

-- CreateIndex
CREATE INDEX "Transferencia_productoId_idx" ON "Transferencia"("productoId");

-- CreateIndex
CREATE INDEX "Transferencia_tallerOrigenId_fecha_idx" ON "Transferencia"("tallerOrigenId", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "Venta_codigo_key" ON "Venta"("codigo");

-- CreateIndex
CREATE INDEX "Venta_tallerId_fecha_idx" ON "Venta"("tallerId", "fecha");

-- CreateIndex
CREATE INDEX "Venta_fecha_idx" ON "Venta"("fecha");

-- CreateIndex
CREATE INDEX "Venta_clienteId_idx" ON "Venta"("clienteId");

-- CreateIndex
CREATE INDEX "Venta_vendedorUsuarioId_idx" ON "Venta"("vendedorUsuarioId");

-- CreateIndex
CREATE INDEX "VentaItem_ventaId_idx" ON "VentaItem"("ventaId");

-- CreateIndex
CREATE INDEX "VentaItem_operarioId_idx" ON "VentaItem"("operarioId");

-- CreateIndex
CREATE INDEX "VentaItem_productoId_idx" ON "VentaItem"("productoId");

-- CreateIndex
CREATE INDEX "PagoVenta_ventaId_idx" ON "PagoVenta"("ventaId");

-- CreateIndex
CREATE UNIQUE INDEX "Devolucion_codigo_key" ON "Devolucion"("codigo");

-- CreateIndex
CREATE INDEX "Devolucion_ventaId_idx" ON "Devolucion"("ventaId");

-- CreateIndex
CREATE INDEX "Devolucion_fecha_idx" ON "Devolucion"("fecha");

-- CreateIndex
CREATE INDEX "DevolucionItem_devolucionId_idx" ON "DevolucionItem"("devolucionId");

-- CreateIndex
CREATE INDEX "Garantia_ventaItemId_idx" ON "Garantia"("ventaItemId");

-- CreateIndex
CREATE INDEX "LiquidacionOperario_fecha_idx" ON "LiquidacionOperario"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "LiquidacionOperario_tallerId_fecha_key" ON "LiquidacionOperario"("tallerId", "fecha");

-- CreateIndex
CREATE INDEX "LiquidacionLinea_liquidacionId_idx" ON "LiquidacionLinea"("liquidacionId");

-- CreateIndex
CREATE INDEX "LiquidacionLinea_operarioId_idx" ON "LiquidacionLinea"("operarioId");

-- CreateIndex
CREATE UNIQUE INDEX "PagoLiquidacion_comprobanteCodigo_key" ON "PagoLiquidacion"("comprobanteCodigo");

-- CreateIndex
CREATE INDEX "PagoLiquidacion_liquidacionId_idx" ON "PagoLiquidacion"("liquidacionId");

-- CreateIndex
CREATE INDEX "PagoLiquidacion_operarioId_idx" ON "PagoLiquidacion"("operarioId");

-- CreateIndex
CREATE INDEX "AjusteLiquidacion_liquidacionId_idx" ON "AjusteLiquidacion"("liquidacionId");

-- CreateIndex
CREATE INDEX "AjusteLiquidacion_operarioId_idx" ON "AjusteLiquidacion"("operarioId");

-- CreateIndex
CREATE INDEX "TasaCambio_moneda_fechaVigencia_idx" ON "TasaCambio"("moneda", "fechaVigencia");

-- CreateIndex
CREATE INDEX "AuditLog_fecha_idx" ON "AuditLog"("fecha");

-- CreateIndex
CREATE INDEX "AuditLog_usuarioId_fecha_idx" ON "AuditLog"("usuarioId", "fecha");

-- CreateIndex
CREATE INDEX "AuditLog_entidad_fecha_idx" ON "AuditLog"("entidad", "fecha");

-- AddForeignKey
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_tallerId_fkey" FOREIGN KEY ("tallerId") REFERENCES "Taller"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_operarioId_fkey" FOREIGN KEY ("operarioId") REFERENCES "Operario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperarioTaller" ADD CONSTRAINT "OperarioTaller_operarioId_fkey" FOREIGN KEY ("operarioId") REFERENCES "Operario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperarioTaller" ADD CONSTRAINT "OperarioTaller_tallerId_fkey" FOREIGN KEY ("tallerId") REFERENCES "Taller"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Producto" ADD CONSTRAINT "Producto_tallerId_fkey" FOREIGN KEY ("tallerId") REFERENCES "Taller"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInventario" ADD CONSTRAINT "MovimientoInventario_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInventario" ADD CONSTRAINT "MovimientoInventario_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInventario" ADD CONSTRAINT "MovimientoInventario_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "Venta"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInventario" ADD CONSTRAINT "MovimientoInventario_transferenciaId_fkey" FOREIGN KEY ("transferenciaId") REFERENCES "Transferencia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoInventario" ADD CONSTRAINT "MovimientoInventario_devolucionId_fkey" FOREIGN KEY ("devolucionId") REFERENCES "Devolucion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transferencia" ADD CONSTRAINT "Transferencia_tallerOrigenId_fkey" FOREIGN KEY ("tallerOrigenId") REFERENCES "Taller"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transferencia" ADD CONSTRAINT "Transferencia_tallerDestinoId_fkey" FOREIGN KEY ("tallerDestinoId") REFERENCES "Taller"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transferencia" ADD CONSTRAINT "Transferencia_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transferencia" ADD CONSTRAINT "Transferencia_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Venta" ADD CONSTRAINT "Venta_tallerId_fkey" FOREIGN KEY ("tallerId") REFERENCES "Taller"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Venta" ADD CONSTRAINT "Venta_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Venta" ADD CONSTRAINT "Venta_vendedorUsuarioId_fkey" FOREIGN KEY ("vendedorUsuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Venta" ADD CONSTRAINT "Venta_plantillaId_fkey" FOREIGN KEY ("plantillaId") REFERENCES "PlantillaTicket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VentaItem" ADD CONSTRAINT "VentaItem_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "Venta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VentaItem" ADD CONSTRAINT "VentaItem_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VentaItem" ADD CONSTRAINT "VentaItem_operarioId_fkey" FOREIGN KEY ("operarioId") REFERENCES "Operario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoVenta" ADD CONSTRAINT "PagoVenta_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "Venta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Devolucion" ADD CONSTRAINT "Devolucion_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "Venta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Devolucion" ADD CONSTRAINT "Devolucion_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucionItem" ADD CONSTRAINT "DevolucionItem_devolucionId_fkey" FOREIGN KEY ("devolucionId") REFERENCES "Devolucion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucionItem" ADD CONSTRAINT "DevolucionItem_ventaItemId_fkey" FOREIGN KEY ("ventaItemId") REFERENCES "VentaItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garantia" ADD CONSTRAINT "Garantia_ventaItemId_fkey" FOREIGN KEY ("ventaItemId") REFERENCES "VentaItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garantia" ADD CONSTRAINT "Garantia_movimientoInventarioId_fkey" FOREIGN KEY ("movimientoInventarioId") REFERENCES "MovimientoInventario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiquidacionOperario" ADD CONSTRAINT "LiquidacionOperario_tallerId_fkey" FOREIGN KEY ("tallerId") REFERENCES "Taller"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiquidacionOperario" ADD CONSTRAINT "LiquidacionOperario_cerradaPor_fkey" FOREIGN KEY ("cerradaPor") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiquidacionLinea" ADD CONSTRAINT "LiquidacionLinea_liquidacionId_fkey" FOREIGN KEY ("liquidacionId") REFERENCES "LiquidacionOperario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiquidacionLinea" ADD CONSTRAINT "LiquidacionLinea_operarioId_fkey" FOREIGN KEY ("operarioId") REFERENCES "Operario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoLiquidacion" ADD CONSTRAINT "PagoLiquidacion_liquidacionId_fkey" FOREIGN KEY ("liquidacionId") REFERENCES "LiquidacionOperario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoLiquidacion" ADD CONSTRAINT "PagoLiquidacion_operarioId_fkey" FOREIGN KEY ("operarioId") REFERENCES "Operario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AjusteLiquidacion" ADD CONSTRAINT "AjusteLiquidacion_liquidacionId_fkey" FOREIGN KEY ("liquidacionId") REFERENCES "LiquidacionOperario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AjusteLiquidacion" ADD CONSTRAINT "AjusteLiquidacion_operarioId_fkey" FOREIGN KEY ("operarioId") REFERENCES "Operario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AjusteLiquidacion" ADD CONSTRAINT "AjusteLiquidacion_devolucionId_fkey" FOREIGN KEY ("devolucionId") REFERENCES "Devolucion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TasaCambio" ADD CONSTRAINT "TasaCambio_actualizadoPor_fkey" FOREIGN KEY ("actualizadoPor") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tallerId_fkey" FOREIGN KEY ("tallerId") REFERENCES "Taller"("id") ON DELETE SET NULL ON UPDATE CASCADE;

