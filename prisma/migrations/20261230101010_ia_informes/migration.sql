-- Módulo IA (F3, plan docs/PLAN-MODULO-IA.md §6): informes generados.
-- 100% aditiva: una tabla nueva (AiInforme), sin tocar tablas existentes.
-- usuarioId/tallerId como TEXT plano (patrón AuditLog/AiConversacion);
-- tallerId NULL = informe sobre todos los talleres.

-- CreateTable
CREATE TABLE "AiInforme" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tallerId" TEXT,
    "plantilla" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "periodoDesde" TIMESTAMP(3) NOT NULL,
    "periodoHasta" TIMESTAMP(3) NOT NULL,
    "contenidoMd" TEXT NOT NULL,
    "datosJson" TEXT,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiInforme_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiInforme_usuarioId_createdAt_idx" ON "AiInforme"("usuarioId", "createdAt");

-- CreateIndex
CREATE INDEX "AiInforme_plantilla_createdAt_idx" ON "AiInforme"("plantilla", "createdAt");
