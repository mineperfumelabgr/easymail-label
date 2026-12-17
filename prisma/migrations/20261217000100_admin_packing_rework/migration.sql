CREATE TABLE "PackingRework" (
 "id" TEXT NOT NULL, "shop" TEXT NOT NULL, "orderId" TEXT NOT NULL, "orderName" TEXT NOT NULL,
 "openOrderId" TEXT, "requestToken" TEXT NOT NULL, "pendingId" TEXT NOT NULL,
 "shipmentId" TEXT NOT NULL, "voucher" TEXT NOT NULL, "carrier" TEXT NOT NULL,
 "items" JSONB NOT NULL, "note" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'queued', "employeeId" TEXT,
 "labels" JSONB NOT NULL DEFAULT '[]', "verified" JSONB NOT NULL DEFAULT '[]',
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 "completedAt" TIMESTAMP(3), CONSTRAINT "PackingRework_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PackingRework_pendingId_key" ON "PackingRework"("pendingId");
CREATE UNIQUE INDEX "PackingRework_shop_openOrderId_key" ON "PackingRework"("shop", "openOrderId");
CREATE UNIQUE INDEX "PackingRework_shop_requestToken_key" ON "PackingRework"("shop", "requestToken");
CREATE INDEX "PackingRework_shop_status_createdAt_idx" ON "PackingRework"("shop", "status", "createdAt");
