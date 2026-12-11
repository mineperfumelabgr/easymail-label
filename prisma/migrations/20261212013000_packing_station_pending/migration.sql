CREATE TABLE "PackingStationPending" (
  "id" TEXT NOT NULL,
  "shop" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "orderName" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "carrier" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'queued',
  "labels" JSONB NOT NULL DEFAULT '[]',
  "verified" JSONB NOT NULL DEFAULT '[]',
  "message" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PackingStationPending_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PackingStationPending_shop_orderId_key" ON "PackingStationPending"("shop", "orderId");
CREATE INDEX "PackingStationPending_shop_employeeId_position_idx" ON "PackingStationPending"("shop", "employeeId", "position");
