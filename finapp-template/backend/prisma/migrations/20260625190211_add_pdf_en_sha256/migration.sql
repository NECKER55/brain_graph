-- AlterTable
ALTER TABLE "File" ADD COLUMN     "url_pdf_en" TEXT,
ADD COLUMN     "sha256" TEXT;

-- CreateIndex
CREATE INDEX "File_personaId_sha256_idx" ON "File"("personaId", "sha256");
