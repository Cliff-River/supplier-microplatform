-- AlterTable
ALTER TABLE "quote"
ADD COLUMN "quantitySnapshot" DECIMAL(14,3),
ADD COLUMN "unitSnapshot" TEXT,
ADD COLUMN "calculationRuleVersion" INTEGER NOT NULL DEFAULT 1;
