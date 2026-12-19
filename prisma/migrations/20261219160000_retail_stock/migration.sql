CREATE TABLE "RetailStock" (
  "shop" TEXT PRIMARY KEY, "revision" INTEGER NOT NULL DEFAULT 0,
  "enabled" BOOLEAN NOT NULL DEFAULT false, "state" JSONB NOT NULL
);
CREATE TABLE "RetailEvent" (
  "id" TEXT PRIMARY KEY, "shop" TEXT NOT NULL, "actor" TEXT NOT NULL,
  "action" TEXT NOT NULL, "details" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RetailEvent_shop_createdAt_idx" ON "RetailEvent"("shop","createdAt");
CREATE TABLE "RetailVisibility" (
  "deviceId" TEXT PRIMARY KEY, "shop" TEXT NOT NULL, "visible" BOOLEAN NOT NULL DEFAULT false,
  "permitHash" TEXT, "expires" TIMESTAMP(3), "managerId" TEXT
);
