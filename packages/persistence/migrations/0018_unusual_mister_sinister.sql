CREATE TABLE "avatar_frames" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"image" text NOT NULL,
	"version" varchar(16) NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"disabled_at" bigint,
	CONSTRAINT "avatar_frames_id_format" CHECK ("avatar_frames"."id" ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "avatar_frames_name_length" CHECK (char_length("avatar_frames"."name") between 1 and 24),
	CONSTRAINT "avatar_frames_image_format" CHECK ("avatar_frames"."image" ~ ('^data:image/(png|jpeg|gif|webp)' || chr(59) || 'base64,[A-Za-z0-9+/]+={0,2}$') and char_length("avatar_frames"."image") <= 2800000),
	CONSTRAINT "avatar_frames_version_format" CHECK ("avatar_frames"."version" ~ '^[0-9a-f]{16}$'),
	CONSTRAINT "avatar_frames_created_at_safe" CHECK ("avatar_frames"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "avatar_frames_updated_at_safe" CHECK ("avatar_frames"."updated_at" between "avatar_frames"."created_at" and 9007199254740991),
	CONSTRAINT "avatar_frames_disabled_at_safe" CHECK ("avatar_frames"."disabled_at" is null or "avatar_frames"."disabled_at" between "avatar_frames"."created_at" and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "avatar_frame_id" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_avatar_frame_id_avatar_frames_id_fk" FOREIGN KEY ("avatar_frame_id") REFERENCES "public"."avatar_frames"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_avatar_frame_id_format" CHECK ("accounts"."avatar_frame_id" is null or "accounts"."avatar_frame_id" ~ '^[A-Za-z0-9_-]{1,128}$');