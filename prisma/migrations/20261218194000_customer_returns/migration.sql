ALTER TABLE "CourierShipment" ADD COLUMN "returnTargetId" TEXT, ADD COLUMN "returnDeliveryId" TEXT, ADD COLUMN "returnSending" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "CourierShipment_returnTargetId_key" ON "CourierShipment"("returnTargetId");
