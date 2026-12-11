CREATE TABLE "PackingStationPending" (
  "id" TEXT NOT NULL,
  "shop" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "orderName" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "carrier" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'issuing',
  "labels" JSONB NOT NULL DEFAULT '[]',
  "verified" JSONB NOT NULL DEFAULT '[]',
  "message" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PackingStationPending_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PackingStationPending_shop_key" ON "PackingStationPending"("shop");
