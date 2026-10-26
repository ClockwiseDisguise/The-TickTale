CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"username" varchar(32) NOT NULL,
	"display_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"status" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "accounts_username_unique" UNIQUE("username"),
	CONSTRAINT "accounts_id_nonempty" CHECK (length("accounts"."id") > 0),
	CONSTRAINT "accounts_username_canonical" CHECK ("accounts"."username" ~ '^[a-z][a-z0-9_]{2,31}$'),
	CONSTRAINT "accounts_display_name_length" CHECK (char_length("accounts"."display_name") between 1 and 24),
	CONSTRAINT "accounts_password_hash_nonempty" CHECK (length("accounts"."password_hash") > 0),
	CONSTRAINT "accounts_status_valid" CHECK ("accounts"."status" in ('active', 'disabled')),
	CONSTRAINT "accounts_created_at_safe" CHECK ("accounts"."created_at" between 0 and 9007199254740991)
);
