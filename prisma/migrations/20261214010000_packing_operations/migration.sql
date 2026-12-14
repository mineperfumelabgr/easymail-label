ALTER TABLE "PackingStationPending" ADD COLUMN "pickupDate" TEXT;
ALTER TABLE "CourierShipment" ADD COLUMN "pickupDate" TEXT;
CREATE TABLE "PackingAudit" ("id" TEXT NOT NULL,"shop" TEXT NOT NULL,"employeeId" TEXT NOT NULL,"employeeName" TEXT NOT NULL,"sessionId" TEXT,"orderId" TEXT,"orderName" TEXT,"action" TEXT NOT NULL,"carrier" TEXT,"pickupDate" TEXT,"details" JSONB,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "PackingAudit_pkey" PRIMARY KEY ("id"));
CREATE INDEX "PackingAudit_shop_createdAt_idx" ON "PackingAudit"("shop","createdAt");
CREATE INDEX "PackingAudit_shop_sessionId_idx" ON "PackingAudit"("shop","sessionId");
CREATE INDEX "PackingAudit_shop_orderId_idx" ON "PackingAudit"("shop","orderId");
CREATE UNIQUE INDEX "PackingAudit_shop_sessionId_action_key" ON "PackingAudit"("shop","sessionId","action");
CREATE TABLE "PackingHandoverLock" ("shop" TEXT NOT NULL,"carrier" TEXT NOT NULL,"date" TEXT NOT NULL,"state" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL,CONSTRAINT "PackingHandoverLock_pkey" PRIMARY KEY ("shop","carrier","date"));
