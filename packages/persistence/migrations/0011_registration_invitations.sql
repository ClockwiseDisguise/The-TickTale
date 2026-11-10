CREATE TABLE "registration_invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"created_by" text NOT NULL,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint,
	"used_by" text,
	"revoked_at" bigint,
	CONSTRAINT "registration_invitations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "registration_invitations_id_nonempty" CHECK (length("registration_invitations"."id") > 0),
	CONSTRAINT "registration_invitations_hash_valid" CHECK ("registration_invitations"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "registration_invitations_creator_nonempty" CHECK (length("registration_invitations"."created_by") > 0),
	CONSTRAINT "registration_invitations_created_at_safe" CHECK ("registration_invitations"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "registration_invitations_expiry_safe" CHECK ("registration_invitations"."expires_at" > "registration_invitations"."created_at" and "registration_invitations"."expires_at" <= 9007199254740991),
	CONSTRAINT "registration_invitations_used_valid" CHECK (("registration_invitations"."used_at" is null and "registration_invitations"."used_by" is null) or ("registration_invitations"."used_at" is not null and "registration_invitations"."used_by" is not null and length("registration_invitations"."used_by") > 0 and "registration_invitations"."used_at" >= "registration_invitations"."created_at" and "registration_invitations"."used_at" < "registration_invitations"."expires_at")),
	CONSTRAINT "registration_invitations_revoked_valid" CHECK ("registration_invitations"."revoked_at" is null or ("registration_invitations"."revoked_at" >= "registration_invitations"."created_at" and "registration_invitations"."revoked_at" <= 9007199254740991 and "registration_invitations"."used_at" is null))
);
--> statement-breakpoint
CREATE INDEX "registration_invitations_created_order" ON "registration_invitations" USING btree ("created_at" DESC NULLS LAST,"id");