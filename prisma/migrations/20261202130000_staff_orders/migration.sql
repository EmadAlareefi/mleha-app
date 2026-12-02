-- CreateEnum
CREATE TYPE "StaffOrderStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StaffBalanceTransactionType" AS ENUM ('ORDER_CHARGE', 'SALARY_DEDUCTION', 'ADJUSTMENT');

-- CreateTable
CREATE TABLE "StaffOrder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "StaffOrderStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "totalCost" DECIMAL(12,2),
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "stockSyncStatus" TEXT,
    "stockSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "variantId" TEXT,
    "sku" TEXT,
    "productName" TEXT NOT NULL,
    "variantName" TEXT,
    "imageUrl" TEXT,
    "quantity" INTEGER NOT NULL,
    "sallaPrice" DECIMAL(12,2),
    "cost" DECIMAL(12,2),
    "stockStatus" TEXT,
    "stockError" TEXT,
    "stockSyncedAt" TIMESTAMP(3),

    CONSTRAINT "StaffOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffBalanceTransaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "StaffBalanceTransactionType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "referenceType" TEXT,
    "referenceId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdByName" TEXT,

    CONSTRAINT "StaffBalanceTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StaffOrder_status_createdAt_idx" ON "StaffOrder"("status", "createdAt");

-- CreateIndex
CREATE INDEX "StaffOrder_userId_idx" ON "StaffOrder"("userId");

-- CreateIndex
CREATE INDEX "StaffOrderItem_orderId_idx" ON "StaffOrderItem"("orderId");

-- CreateIndex
CREATE INDEX "StaffBalanceTransaction_userId_createdAt_idx" ON "StaffBalanceTransaction"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StaffBalanceTransaction_referenceType_referenceId_key" ON "StaffBalanceTransaction"("referenceType", "referenceId");

-- AddForeignKey
ALTER TABLE "StaffOrder" ADD CONSTRAINT "StaffOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "OrderUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffOrderItem" ADD CONSTRAINT "StaffOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "StaffOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffBalanceTransaction" ADD CONSTRAINT "StaffBalanceTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "OrderUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

