-- CreateTable
CREATE TABLE "Credenziali" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Credenziali_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Persona" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "credenzialiId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Persona_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "File" (
    "id" TEXT NOT NULL,
    "personaId" TEXT NOT NULL,
    "url_pdf" TEXT,
    "titolo" TEXT NOT NULL,
    "testo" TEXT,
    "categorie" JSONB,
    "metadata" JSONB,
    "pos_x" DOUBLE PRECISION,
    "pos_y" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "File_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Credenziali_email_key" ON "Credenziali"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Persona_username_key" ON "Persona"("username");

-- CreateIndex
CREATE UNIQUE INDEX "Persona_credenzialiId_key" ON "Persona"("credenzialiId");

-- AddForeignKey
ALTER TABLE "Persona" ADD CONSTRAINT "Persona_credenzialiId_fkey" FOREIGN KEY ("credenzialiId") REFERENCES "Credenziali"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "File" ADD CONSTRAINT "File_personaId_fkey" FOREIGN KEY ("personaId") REFERENCES "Persona"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
