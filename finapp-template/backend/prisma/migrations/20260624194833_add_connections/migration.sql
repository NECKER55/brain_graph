-- CreateTable
CREATE TABLE "Connection" (
    "id" TEXT NOT NULL,
    "personaId" TEXT NOT NULL,
    "fileAId" TEXT NOT NULL,
    "fileBId" TEXT NOT NULL,
    "concept" TEXT NOT NULL,
    "explanation" TEXT,
    "snippetA" TEXT,
    "snippetB" TEXT,
    "strength" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Connection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Connection_personaId_idx" ON "Connection"("personaId");

-- CreateIndex
CREATE INDEX "Connection_fileAId_idx" ON "Connection"("fileAId");

-- CreateIndex
CREATE INDEX "Connection_fileBId_idx" ON "Connection"("fileBId");

-- AddForeignKey
ALTER TABLE "Connection" ADD CONSTRAINT "Connection_personaId_fkey" FOREIGN KEY ("personaId") REFERENCES "Persona"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Connection" ADD CONSTRAINT "Connection_fileAId_fkey" FOREIGN KEY ("fileAId") REFERENCES "File"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Connection" ADD CONSTRAINT "Connection_fileBId_fkey" FOREIGN KEY ("fileBId") REFERENCES "File"("id") ON DELETE CASCADE ON UPDATE CASCADE;
