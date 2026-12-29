-- CreateTable
CREATE TABLE "ShortageCase" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderNumber" TEXT,
    "placedAt" TIMESTAMP(3),
    "state" TEXT NOT NULL DEFAULT 'sourcing',
    "holdActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "decision" TEXT,
    "decisionByName" TEXT,
    "decisionAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "shelfState" TEXT NOT NULL DEFAULT 'none',
    "shelfOwnerId" TEXT,
    "shelfOwnerName" TEXT,
    "shelfClaimedAt" TIMESTAMP(3),
    "storedAt" TIMESTAMP(3),
    "shelfItems" JSONB NOT NULL DEFAULT '[]',
    "reportedById" TEXT,
    "reportedByName" TEXT,
    "reportNote" TEXT,
    "lastError" TEXT,
    "refundStatus" TEXT NOT NULL DEFAULT 'none',
    "refundAmount" DECIMAL(12,2),
    "refundCurrency" TEXT,
    "refundTransactionId" TEXT,
    "refundError" TEXT,
    "refundedAt" TIMESTAMP(3),
    "supplementState" TEXT NOT NULL DEFAULT 'none',
    "supplementCourier" TEXT,
    "supplementTracking" TEXT,
    "supplementLabelUrl" TEXT,
    "supplementShipmentId" TEXT,
    "supplementShippedAt" TIMESTAMP(3),
    "events" JSONB NOT NULL DEFAULT '[]',
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShortageCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShortageLine" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "productId" TEXT,
    "sku" TEXT,
    "name" TEXT NOT NULL,
    "size" TEXT,
    "color" TEXT,
    "imageUrl" TEXT,
    "valueIds" TEXT[],
    "variantKey" TEXT NOT NULL,
    "orderedQuantity" INTEGER NOT NULL DEFAULT 1,
    "quantityMissing" INTEGER NOT NULL,
    "quantityAllocated" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'sourcing',
    "originalExpectedAt" TIMESTAMP(3),
    "expectedAt" TIMESTAMP(3),
    "postponements" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "removal" TEXT NOT NULL DEFAULT 'none',
    "stockFix" TEXT NOT NULL DEFAULT 'none',
    "stockFixQuantity" INTEGER NOT NULL DEFAULT 0,
    "stockFixError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShortageLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockArrival" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "variantKey" TEXT NOT NULL,
    "productId" TEXT,
    "sku" TEXT,
    "name" TEXT NOT NULL,
    "size" TEXT,
    "color" TEXT,
    "quantity" INTEGER NOT NULL,
    "remaining" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'arrival',
    "allocations" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockArrival_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShortageCase_merchantId_orderId_idx" ON "ShortageCase"("merchantId", "orderId");

-- CreateIndex
CREATE INDEX "ShortageCase_merchantId_state_placedAt_idx" ON "ShortageCase"("merchantId", "state", "placedAt");

-- CreateIndex
CREATE INDEX "ShortageCase_shelfState_shelfOwnerId_idx" ON "ShortageCase"("shelfState", "shelfOwnerId");

-- CreateIndex
CREATE INDEX "ShortageCase_refundStatus_idx" ON "ShortageCase"("refundStatus");

-- CreateIndex
CREATE INDEX "ShortageLine_variantKey_state_idx" ON "ShortageLine"("variantKey", "state");

-- CreateIndex
CREATE INDEX "ShortageLine_state_expectedAt_idx" ON "ShortageLine"("state", "expectedAt");

-- CreateIndex
CREATE INDEX "ShortageLine_stockFix_idx" ON "ShortageLine"("stockFix");

-- CreateIndex
CREATE UNIQUE INDEX "ShortageLine_caseId_itemId_key" ON "ShortageLine"("caseId", "itemId");

-- CreateIndex
CREATE INDEX "StockArrival_merchantId_createdAt_idx" ON "StockArrival"("merchantId", "createdAt");

-- CreateIndex
CREATE INDEX "StockArrival_variantKey_createdAt_idx" ON "StockArrival"("variantKey", "createdAt");

-- AddForeignKey
ALTER TABLE "ShortageLine" ADD CONSTRAINT "ShortageLine_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ShortageCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One case that is not closed per order. Prisma cannot express partial indexes.
CREATE UNIQUE INDEX "ShortageCase_open_order_key" ON "ShortageCase"("merchantId", "orderId") WHERE "state" <> 'closed';
