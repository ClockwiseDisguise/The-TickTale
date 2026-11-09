ALTER TABLE "accounts" RENAME COLUMN "profile_hidden" TO "records_visibility";--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "records_visibility" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "records_visibility" TYPE text USING (CASE WHEN "records_visibility" THEN 'private' ELSE 'public' END);--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "records_visibility" SET DEFAULT 'public';--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "records_visibility" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_records_visibility_valid" CHECK ("records_visibility" in ('public', 'friends', 'private'));
