-- CreateEnum
CREATE TYPE "PresidencyTransferStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "PresidencyTransfer" (
    "id" TEXT NOT NULL,
    "clubId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "status" "PresidencyTransferStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,

    CONSTRAINT "PresidencyTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PresidencyTransfer_status_idx" ON "PresidencyTransfer"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PresidencyTransfer_clubId_key" ON "PresidencyTransfer"("clubId") WHERE ("status" = 'PENDING');

-- AddForeignKey
ALTER TABLE "PresidencyTransfer" ADD CONSTRAINT "PresidencyTransfer_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PresidencyTransfer" ADD CONSTRAINT "PresidencyTransfer_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PresidencyTransfer" ADD CONSTRAINT "PresidencyTransfer_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PresidencyTransfer" ADD CONSTRAINT "PresidencyTransfer_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
