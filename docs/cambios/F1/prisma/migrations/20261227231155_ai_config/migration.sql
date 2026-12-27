-- CreateTable
CREATE TABLE "AiConfig" (
    "id" TEXT NOT NULL DEFAULT 'unico',
    "proveedor" TEXT NOT NULL,
    "apiKeyCifrada" TEXT NOT NULL,
    "apiKeyHint" TEXT NOT NULL,
    "modeloPrincipal" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "ultimaPruebaOk" BOOLEAN,
    "ultimaPruebaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiConfig_pkey" PRIMARY KEY ("id")
);
