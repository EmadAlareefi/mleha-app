ALTER TABLE "Complaint" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "Complaint" ADD COLUMN IF NOT EXISTS "archivedBy" TEXT;

ALTER TABLE "ShipmentWatchDone" ADD COLUMN IF NOT EXISTS "ruleVersion" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS "ComplaintEdit" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "editedBy" TEXT NOT NULL,
    "viaApi" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ComplaintEdit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ComplaintEdit_entityType_entityId_createdAt_idx" ON "ComplaintEdit"("entityType", "entityId", "createdAt");

CREATE TABLE IF NOT EXISTS "UploadedFile" (
    "id" TEXT NOT NULL,
    "ownerType" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UploadedFile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "UploadedFile_ownerType_ownerId_sha256_key" ON "UploadedFile"("ownerType", "ownerId", "sha256");
