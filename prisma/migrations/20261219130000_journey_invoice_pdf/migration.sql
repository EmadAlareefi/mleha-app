CREATE TABLE "JourneyInvoicePdf" (
  "merchantId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "pdf" BYTEA NOT NULL,
  PRIMARY KEY ("merchantId", "orderId", "expiresAt")
);
CREATE INDEX "JourneyInvoicePdf_expiresAt_idx" ON "JourneyInvoicePdf" ("expiresAt");
