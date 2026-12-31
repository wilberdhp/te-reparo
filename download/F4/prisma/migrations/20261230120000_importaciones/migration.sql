-- Módulo IA (F4, plan docs/PLAN-MODULO-IA.md §8-§9): importación masiva.
-- 100% aditiva: dos tablas nuevas (ImportacionLote/ImportacionFila),
-- sin tocar ninguna tabla existente. Las filas van en tabla propia para
-- paginar/filtrar/editar en servidor con miles de registros (plan §9).

-- CreateTable
CREATE TABLE "ImportacionLote" (
    "id" TEXT NOT NULL,
    "tallerId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "conversacionId" TEXT,
    "origen" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "estructuraJson" TEXT,
    "totalFilas" INTEGER NOT NULL DEFAULT 0,
    "chunksTotal" INTEGER NOT NULL DEFAULT 0,
    "chunksHechos" INTEGER NOT NULL DEFAULT 0,
    "resumenJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmadoAt" TIMESTAMP(3),

    CONSTRAINT "ImportacionLote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportacionFila" (
    "id" TEXT NOT NULL,
    "loteId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "estado" TEXT NOT NULL,
    "productoId" TEXT,
    "confianza" DECIMAL(65,30),
    "datosJson" TEXT NOT NULL,
    "origenJson" TEXT,
    "camposIaJson" TEXT,
    "error" TEXT,
    "incluida" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportacionFila_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ImportacionLote_tallerId_createdAt_idx" ON "ImportacionLote"("tallerId", "createdAt");

-- CreateIndex
CREATE INDEX "ImportacionLote_estado_createdAt_idx" ON "ImportacionLote"("estado", "createdAt");

-- CreateIndex
CREATE INDEX "ImportacionFila_loteId_estado_idx" ON "ImportacionFila"("loteId", "estado");

-- CreateIndex
CREATE INDEX "ImportacionFila_loteId_numero_idx" ON "ImportacionFila"("loteId", "numero");

-- AddForeignKey
ALTER TABLE "ImportacionFila" ADD CONSTRAINT "ImportacionFila_loteId_fkey" FOREIGN KEY ("loteId") REFERENCES "ImportacionLote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
