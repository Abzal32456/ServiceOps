-- AlterTable
ALTER TABLE "work_order" ADD COLUMN     "assignee_id" UUID;

-- CreateIndex
CREATE INDEX "work_order_organization_id_assignee_id_status_idx" ON "work_order"("organization_id", "assignee_id", "status");

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
