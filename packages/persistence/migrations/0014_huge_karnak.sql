CREATE TABLE "ai_presets" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"base_url" text NOT NULL,
	"revision" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"archived_at" bigint,
	"invalidated_at" bigint,
	CONSTRAINT "ai_presets_id_format" CHECK ("ai_presets"."id" ~ '^[A-Za-z0-9_-]{1,64}$'),
	CONSTRAINT "ai_presets_name_length" CHECK (char_length("ai_presets"."name") between 1 and 60),
	CONSTRAINT "ai_presets_base_url_length" CHECK (char_length("ai_presets"."base_url") between 1 and 2048),
	CONSTRAINT "ai_presets_revision_safe" CHECK ("ai_presets"."revision" between 1 and 9007199254740991),
	CONSTRAINT "ai_presets_created_at_safe" CHECK ("ai_presets"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "ai_presets_updated_at_safe" CHECK ("ai_presets"."updated_at" between "ai_presets"."created_at" and 9007199254740991),
	CONSTRAINT "ai_presets_archived_at_safe" CHECK ("ai_presets"."archived_at" is null or "ai_presets"."archived_at" between "ai_presets"."created_at" and 9007199254740991),
	CONSTRAINT "ai_presets_invalidated_at_safe" CHECK ("ai_presets"."invalidated_at" is null or ("ai_presets"."archived_at" is not null and "ai_presets"."invalidated_at" between "ai_presets"."archived_at" and 9007199254740991))
);
