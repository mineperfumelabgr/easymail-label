ALTER TABLE "Employee" ADD COLUMN "packingPinHash" TEXT, ADD COLUMN "packingPinKey" TEXT, ADD COLUMN "packingEnabled" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Employee_shop_packingPinKey_key" ON "Employee"("shop","packingPinKey");
CREATE TABLE "PackingDevice" (
  "id" TEXT NOT NULL,
  "shop" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tokenHash" TEXT,
  "pairHash" TEXT,
  "pairExpires" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "lastSeenAt" TIMESTAMP(3),
  "sessionHash" TEXT,
  "sessionExpires" TIMESTAMP(3),
  "employeeId" TEXT,
  "lastPinAttemptAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PackingDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PackingDevice_tokenHash_key" ON "PackingDevice"("tokenHash");
CREATE UNIQUE INDEX "PackingDevice_pairHash_key" ON "PackingDevice"("pairHash");
CREATE UNIQUE INDEX "PackingDevice_sessionHash_key" ON "PackingDevice"("sessionHash");
CREATE INDEX "PackingDevice_shop_employeeId_idx" ON "PackingDevice"("shop","employeeId");
