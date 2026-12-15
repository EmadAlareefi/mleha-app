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
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "resolution" TEXT,
    "resolutionGiven" TEXT,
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

-- CreateTable
CREATE TABLE "ComplaintProductFix" (
    "productKey" TEXT NOT NULL,
    "fixedAt" TIMESTAMP(3) NOT NULL,
    "fixedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComplaintProductFix_pkey" PRIMARY KEY ("productKey")
);

-- CreateTable
CREATE TABLE "ShipmentIssue" (
    "id" TEXT NOT NULL,
    "trackingNumber" TEXT NOT NULL,
    "carrier" TEXT NOT NULL,
    "orderId" TEXT,
    "orderNumber" TEXT,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "destinationCity" TEXT,
    "sentAt" TIMESTAMP(3),
    "type" TEXT NOT NULL,
    "rule" TEXT,
    "autoDetected" BOOLEAN NOT NULL DEFAULT false,
    "sources" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastEventAt" TIMESTAMP(3),
    "claimStatus" TEXT NOT NULL DEFAULT 'new',
    "claimTicket" TEXT,
    "claimAmount" DECIMAL(10,2),
    "claimCompensation" DECIMAL(10,2),
    "claimReply" TEXT,
    "claimNote" TEXT,
    "claimFiledAt" TIMESTAMP(3),
    "claimRepliedAt" TIMESTAMP(3),
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShipmentIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentIssueReport" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "externalId" TEXT,
    "reportedBy" TEXT,
    "text" TEXT NOT NULL,
    "attachments" JSONB,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentIssueReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentWatchDone" (
    "trackingNumber" TEXT NOT NULL,
    "doneAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentWatchDone_pkey" PRIMARY KEY ("trackingNumber")
);

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_externalId_key" ON "Complaint"("externalId");
CREATE INDEX "Complaint_status_idx" ON "Complaint"("status");
CREATE INDEX "Complaint_complaintDate_idx" ON "Complaint"("complaintDate");
CREATE INDEX "Complaint_sku_complaintDate_idx" ON "Complaint"("sku", "complaintDate");
CREATE INDEX "Complaint_sallaProductId_complaintDate_idx" ON "Complaint"("sallaProductId", "complaintDate");
CREATE INDEX "Complaint_customerPhone_idx" ON "Complaint"("customerPhone");
CREATE INDEX "ComplaintProductAlert_productKey_sentAt_idx" ON "ComplaintProductAlert"("productKey", "sentAt");
CREATE UNIQUE INDEX "ShipmentIssue_trackingNumber_key" ON "ShipmentIssue"("trackingNumber");
CREATE INDEX "ShipmentIssue_detectedAt_idx" ON "ShipmentIssue"("detectedAt");
CREATE INDEX "ShipmentIssue_orderNumber_idx" ON "ShipmentIssue"("orderNumber");
CREATE INDEX "ShipmentIssue_claimStatus_idx" ON "ShipmentIssue"("claimStatus");
CREATE UNIQUE INDEX "ShipmentIssueReport_externalId_key" ON "ShipmentIssueReport"("externalId");
CREATE INDEX "ShipmentIssueReport_issueId_idx" ON "ShipmentIssueReport"("issueId");

-- AddForeignKey
ALTER TABLE "ShipmentIssueReport" ADD CONSTRAINT "ShipmentIssueReport_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "ShipmentIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;
