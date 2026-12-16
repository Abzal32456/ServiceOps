-- Funnel measurement without third-party analytics (ADR 0009): the link label stored with a request, and an anonymous daily visit counter.
ALTER TABLE "lead" ADD COLUMN "src" TEXT;

CREATE TABLE "landing_visit" (
    "day" DATE NOT NULL,
    "src" TEXT NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "landing_visit_pkey" PRIMARY KEY ("day","src")
);
