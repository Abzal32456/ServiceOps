-- Requests for a pilot from the public landing page: a global table of the platform operator, no organization_id (ADR 0009).
CREATE TABLE "lead" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "technicians" TEXT NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "lead_created_at_idx" ON "lead"("created_at");
