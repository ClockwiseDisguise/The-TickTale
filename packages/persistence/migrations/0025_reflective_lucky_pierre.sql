CREATE TABLE "card_backs" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"image" text NOT NULL,
	"version" varchar(16) NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"disabled_at" bigint,
	CONSTRAINT "card_backs_id_format" CHECK ("card_backs"."id" ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "card_backs_name_length" CHECK (char_length("card_backs"."name") between 1 and 24),
	CONSTRAINT "card_backs_image_format" CHECK ("card_backs"."image" ~ ('^data:image/(png|webp)' || chr(59) || 'base64,[A-Za-z0-9+/]+={0,2}$') and char_length("card_backs"."image") <= 2800000),
	CONSTRAINT "card_backs_version_format" CHECK ("card_backs"."version" ~ '^[0-9a-f]{16}$'),
	CONSTRAINT "card_backs_dimensions_positive" CHECK ("card_backs"."width" > 0 and "card_backs"."height" > 0),
	CONSTRAINT "card_backs_created_at_safe" CHECK ("card_backs"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "card_backs_updated_at_safe" CHECK ("card_backs"."updated_at" between "card_backs"."created_at" and 9007199254740991),
	CONSTRAINT "card_backs_disabled_at_safe" CHECK ("card_backs"."disabled_at" is null or "card_backs"."disabled_at" between "card_backs"."created_at" and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "card_back_id" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_card_back_id_card_backs_id_fk" FOREIGN KEY ("card_back_id") REFERENCES "public"."card_backs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_card_back_id_format" CHECK ("accounts"."card_back_id" is null or "accounts"."card_back_id" ~ '^[A-Za-z0-9_-]{1,128}$');