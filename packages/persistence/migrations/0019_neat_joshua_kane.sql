CREATE TABLE "bubble_themes" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"image" text NOT NULL,
	"version" varchar(16) NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"slice_top" integer NOT NULL,
	"slice_right" integer NOT NULL,
	"slice_bottom" integer NOT NULL,
	"slice_left" integer NOT NULL,
	"scale_bp" integer NOT NULL,
	"text_color" varchar(7) NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"disabled_at" bigint,
	CONSTRAINT "bubble_themes_id_format" CHECK ("bubble_themes"."id" ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "bubble_themes_name_length" CHECK (char_length("bubble_themes"."name") between 1 and 24),
	CONSTRAINT "bubble_themes_image_format" CHECK ("bubble_themes"."image" ~ ('^data:image/(png|webp)' || chr(59) || 'base64,[A-Za-z0-9+/]+={0,2}$') and char_length("bubble_themes"."image") <= 2800000),
	CONSTRAINT "bubble_themes_version_format" CHECK ("bubble_themes"."version" ~ '^[0-9a-f]{16}$'),
	CONSTRAINT "bubble_themes_dimensions_positive" CHECK ("bubble_themes"."width" > 0 and "bubble_themes"."height" > 0),
	CONSTRAINT "bubble_themes_slice_bounds" CHECK ("bubble_themes"."slice_top" >= 0 and "bubble_themes"."slice_right" >= 0 and "bubble_themes"."slice_bottom" >= 0 and "bubble_themes"."slice_left" >= 0
      and "bubble_themes"."slice_left" + "bubble_themes"."slice_right" < "bubble_themes"."width"
      and "bubble_themes"."slice_top" + "bubble_themes"."slice_bottom" < "bubble_themes"."height"),
	CONSTRAINT "bubble_themes_scale_positive" CHECK ("bubble_themes"."scale_bp" > 0),
	CONSTRAINT "bubble_themes_text_color_format" CHECK ("bubble_themes"."text_color" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "bubble_themes_created_at_safe" CHECK ("bubble_themes"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "bubble_themes_updated_at_safe" CHECK ("bubble_themes"."updated_at" between "bubble_themes"."created_at" and 9007199254740991),
	CONSTRAINT "bubble_themes_disabled_at_safe" CHECK ("bubble_themes"."disabled_at" is null or "bubble_themes"."disabled_at" between "bubble_themes"."created_at" and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "bubble_theme_id" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_bubble_theme_id_bubble_themes_id_fk" FOREIGN KEY ("bubble_theme_id") REFERENCES "public"."bubble_themes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_bubble_theme_id_format" CHECK ("accounts"."bubble_theme_id" is null or "accounts"."bubble_theme_id" ~ '^[A-Za-z0-9_-]{1,128}$');