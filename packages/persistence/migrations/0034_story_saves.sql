CREATE TABLE "story_saves" (
	"owner_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"version" integer NOT NULL,
	"finished" boolean NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "story_saves_owner_id_id_pk" PRIMARY KEY("owner_id","id"),
	CONSTRAINT "story_saves_version_positive" CHECK ("story_saves"."version" > 0),
	CONSTRAINT "story_saves_created_at_safe" CHECK ("story_saves"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "story_saves_updated_at_safe" CHECK ("story_saves"."updated_at" between "story_saves"."created_at" and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "story_saves" ADD CONSTRAINT "story_saves_owner_id_accounts_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;