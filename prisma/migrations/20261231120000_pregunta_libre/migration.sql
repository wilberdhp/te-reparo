-- F6 · Pregunta libre (plan §6 Fase 2): los informes ganan un tipo
-- (PLANTILLA = los de F3 con agregados Prisma; LIBRE = respuesta a una
-- pregunta puntual vía texto→SQL validado) y la pregunta que los originó.
-- Aditivo: columnas nuevas con default, ninguna tabla existente se toca.
ALTER TABLE "AiInforme" ADD COLUMN "tipo" TEXT NOT NULL DEFAULT 'PLANTILLA';
ALTER TABLE "AiInforme" ADD COLUMN "pregunta" TEXT;
