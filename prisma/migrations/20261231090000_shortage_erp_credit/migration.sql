-- ERP credit note for a missing piece refunded after its sale was invoiced.
ALTER TABLE "ShortageLine"
  ADD COLUMN IF NOT EXISTS "refundUnitPrice" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "erpCredit" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "erpCreditQuantity" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "erpCreditInvoiceId" TEXT,
  ADD COLUMN IF NOT EXISTS "erpCreditError" TEXT,
  ADD COLUMN IF NOT EXISTS "erpCreditAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "ShortageLine_erpCredit_idx" ON "ShortageLine"("erpCredit");
