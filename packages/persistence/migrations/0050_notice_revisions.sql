CREATE TABLE "notice_revisions" (
  "id" text NOT NULL,
  "revision" integer NOT NULL,
  "current" boolean NOT NULL,
  "release_version" text,
  "document" jsonb NOT NULL,
  PRIMARY KEY ("id", "revision")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "notice_current_id" ON "notice_revisions" ("id") WHERE "current";
--> statement-breakpoint
CREATE UNIQUE INDEX "notice_current_version" ON "notice_revisions" ("release_version") WHERE "current";
--> statement-breakpoint
INSERT INTO "notice_revisions" ("id", "revision", "current", "document")
SELECT 'legacy-banner', 1, true, jsonb_build_object(
  'id', 'legacy-banner', 'kind', 'announcement', 'state', 'published', 'priority', 'important',
  'title', '站内提醒', 'summary', "content", 'body', '', 'publishAt', "updated_at", 'expiresAt', null,
  'updatedAt', "updated_at", 'updatedBy', "updated_by", 'revision', 1, 'reminderRevision', 1
) FROM "site_banner" WHERE trim("content") <> '';
--> statement-breakpoint
DROP TABLE "site_banner";
