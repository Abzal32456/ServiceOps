-- CreateEnum
CREATE TYPE "work_order_status" AS ENUM ('new', 'assigned', 'in_progress', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "work_order_priority" AS ENUM ('low', 'normal', 'high', 'emergency');

-- CreateTable
CREATE TABLE "work_order" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "location_id" UUID NOT NULL,
    "asset_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" "work_order_priority" NOT NULL DEFAULT 'normal',
    "status" "work_order_status" NOT NULL DEFAULT 'new',
    "cancel_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_order_organization_id_status_number_idx" ON "work_order"("organization_id", "status", "number");

-- CreateIndex
CREATE INDEX "work_order_organization_id_location_id_status_idx" ON "work_order"("organization_id", "location_id", "status");

-- CreateIndex
CREATE INDEX "work_order_organization_id_asset_id_number_idx" ON "work_order"("organization_id", "asset_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "work_order_organization_id_number_key" ON "work_order"("organization_id", "number");

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
