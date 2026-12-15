-- CreateTable
CREATE TABLE "Complaint" (
    "id" TEXT NOT NULL,
    "externalId" TEXT,
    "merchantId" TEXT NOT NULL,
    "orderNumber" TEXT,
    "sallaOrderId" TEXT,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "customerCity" TEXT,
    "sku" TEXT,
    "sallaProductId" TEXT,
    "productName" TEXT,
    "productImageUrl" TEXT,
    "size" TEXT,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'normal',
    "request" TEXT,
    "description" TEXT NOT NULL,
    "shipmentRef" TEXT,
    "attachments" JSONB,
    "reportedBy" TEXT,
    "createdBy" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "status" TEXT NOT NULL DEFAULT 'new',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "complaintDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Complaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplaintProductAlert" (
    "id" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "sku" TEXT,
    "count" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComplaintProductAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_externalId_key" ON "Complaint"("externalId");
CREATE INDEX "Complaint_status_idx" ON "Complaint"("status");
CREATE INDEX "Complaint_complaintDate_idx" ON "Complaint"("complaintDate");
CREATE INDEX "Complaint_sku_complaintDate_idx" ON "Complaint"("sku", "complaintDate");
CREATE INDEX "Complaint_sallaProductId_complaintDate_idx" ON "Complaint"("sallaProductId", "complaintDate");
CREATE INDEX "Complaint_customerPhone_idx" ON "Complaint"("customerPhone");
CREATE INDEX "ComplaintProductAlert_productKey_sentAt_idx" ON "ComplaintProductAlert"("productKey", "sentAt");
