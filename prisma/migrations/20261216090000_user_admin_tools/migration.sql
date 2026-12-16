-- Admin tools for users: a forced password change and a marker for the demo organizations.
ALTER TABLE "organization" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;
