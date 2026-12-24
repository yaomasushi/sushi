-- Borne de commande : paniers en attente d'encaissement au comptoir.
CREATE TABLE "KioskCart" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "mode" "ServiceMode" NOT NULL,
    "lines" JSONB NOT NULL,
    "extrasDeclined" BOOLEAN NOT NULL DEFAULT false,
    "totalCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "KioskCart_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "KioskCart_restaurantId_status_createdAt_idx" ON "KioskCart"("restaurantId", "status", "createdAt");
ALTER TABLE "KioskCart" ADD CONSTRAINT "KioskCart_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
