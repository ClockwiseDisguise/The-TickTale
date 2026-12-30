CREATE TABLE "script_pool_activity" (
	"publication_id" text NOT NULL,
	"account_id" text NOT NULL,
	"collected" boolean DEFAULT false NOT NULL,
	"report" text,
	CONSTRAINT "script_pool_activity_publication_id_account_id_pk" PRIMARY KEY("publication_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "script_publications" (
	"id" text PRIMARY KEY NOT NULL,
	"publisher_id" text NOT NULL,
	"source_id" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"description" text NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"published_at" bigint NOT NULL,
	CONSTRAINT "script_publications_status" CHECK ("script_publications"."status" in ('published', 'withdrawn', 'removed') and "script_publications"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "custom_scripts" ADD COLUMN "origin" jsonb;--> statement-breakpoint
ALTER TABLE "script_pool_activity" ADD CONSTRAINT "script_pool_activity_publication_id_script_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."script_publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "script_pool_activity" ADD CONSTRAINT "script_pool_activity_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "script_publications" ADD CONSTRAINT "script_publications_publisher_id_accounts_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "script_publications_source" ON "script_publications" USING btree ("publisher_id","source_id");--> statement-breakpoint
CREATE INDEX "script_publications_time" ON "script_publications" USING btree ("status","published_at","id");