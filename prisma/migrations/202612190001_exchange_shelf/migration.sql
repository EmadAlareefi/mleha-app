CREATE TABLE "ExchangeReservation" (
 "merchantId" text NOT NULL, "orderId" text NOT NULL, "requestId" text NOT NULL,
 "number" text NOT NULL, "state" text NOT NULL DEFAULT 'pending',
 "owner" text, "employee" text, "items" jsonb NOT NULL DEFAULT '[]',
 "checks" jsonb NOT NULL DEFAULT '{}', "history" jsonb NOT NULL DEFAULT '[]',
 "reservedAt" timestamp(3), "collectedAt" timestamp(3),
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" timestamp(3) NOT NULL,
 PRIMARY KEY ("merchantId","orderId")
);
CREATE INDEX "ExchangeReservation_merchantId_state_createdAt_idx" ON "ExchangeReservation" ("merchantId","state","createdAt");
