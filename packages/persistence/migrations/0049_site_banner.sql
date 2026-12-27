CREATE TABLE "site_banner" (
  "id" text PRIMARY KEY,
  "content" text NOT NULL,
  "updated_at" bigint NOT NULL,
  "updated_by" text NOT NULL,
  CONSTRAINT "site_banner_singleton" CHECK ("id" = 'default')
);
