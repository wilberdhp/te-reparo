-- CreateTable
CREATE TABLE "AiConversacion" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tallerId" TEXT,
    "titulo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiConversacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiMensaje" (
    "id" TEXT NOT NULL,
    "conversacionId" TEXT NOT NULL,
    "rol" TEXT NOT NULL,
    "contenido" TEXT NOT NULL,
    "tipoTarjeta" TEXT,
    "payloadJson" TEXT,
    "accionJson" TEXT,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiMensaje_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiConversacion_usuarioId_updatedAt_idx" ON "AiConversacion"("usuarioId", "updatedAt");

-- CreateIndex
CREATE INDEX "AiMensaje_conversacionId_createdAt_idx" ON "AiMensaje"("conversacionId", "createdAt");

-- AddForeignKey
ALTER TABLE "AiMensaje" ADD CONSTRAINT "AiMensaje_conversacionId_fkey" FOREIGN KEY ("conversacionId") REFERENCES "AiConversacion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
