-- AlterTable
ALTER TABLE "Connection" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'same_concept',
ADD COLUMN     "english" BOOLEAN NOT NULL DEFAULT false;
