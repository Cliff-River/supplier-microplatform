-- AlterEnum
ALTER TYPE "MailStatus" ADD VALUE 'PROCESSING';

-- AlterTable
ALTER TABLE "mail_log" ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "updatedAt" TIMESTAMP(3);

-- 回填历史邮件日志，确保非空表也可安全升级。
UPDATE "mail_log"
SET "updatedAt" = COALESCE("createdAt", CURRENT_TIMESTAMP)
WHERE "updatedAt" IS NULL;

ALTER TABLE "mail_log" ALTER COLUMN "updatedAt" SET NOT NULL;

-- CreateTable
CREATE TABLE "daily_sequence" (
    "prefix" TEXT NOT NULL,
    "day" CHAR(8) NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "daily_sequence_pkey" PRIMARY KEY ("prefix","day")
);

-- CreateIndex
CREATE INDEX "attachment_expiresAt_idx" ON "attachment"("expiresAt");

-- CreateIndex
CREATE INDEX "audit_log_action_createdAt_idx" ON "audit_log"("action", "createdAt");

-- CreateIndex
CREATE INDEX "inquiry_createdByUserId_idx" ON "inquiry"("createdByUserId");

-- CreateIndex
CREATE INDEX "internal_session_expiresAt_idx" ON "internal_session"("expiresAt");

-- CreateIndex
CREATE INDEX "mail_log_status_nextAttemptAt_idx" ON "mail_log"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "mail_log_templateKey_createdAt_idx" ON "mail_log"("templateKey", "createdAt");

-- CreateIndex
CREATE INDEX "order_createdByUserId_idx" ON "order"("createdByUserId");

-- CreateIndex
CREATE INDEX "supplier_session_expiresAt_idx" ON "supplier_session"("expiresAt");
