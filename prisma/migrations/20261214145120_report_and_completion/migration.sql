-- AlterTable
ALTER TABLE "work_order" ADD COLUMN     "completed_at" TIMESTAMPTZ(3),
ADD COLUMN     "completion_summary" TEXT,
ADD COLUMN     "started_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "report" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "public_token" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "report_public_token_key" ON "report"("public_token");

-- CreateIndex
CREATE INDEX "report_organization_id_work_order_id_idx" ON "report"("organization_id", "work_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_work_order_id_version_key" ON "report"("work_order_id", "version");

-- AddForeignKey
ALTER TABLE "report" ADD CONSTRAINT "report_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report" ADD CONSTRAINT "report_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
