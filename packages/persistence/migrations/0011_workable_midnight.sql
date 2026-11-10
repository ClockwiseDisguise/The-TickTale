CREATE TABLE "invitation_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"code" varchar(10) NOT NULL,
	"kind" text NOT NULL,
	"max_uses" integer,
	"used_count" integer DEFAULT 0 NOT NULL,
	"expires_at" bigint,
	"created_by" text NOT NULL,
	"created_at" bigint NOT NULL,
	"revoked_at" bigint,
	CONSTRAINT "invitation_codes_code_unique" UNIQUE("code"),
	CONSTRAINT "invitation_codes_code_format" CHECK ("invitation_codes"."code" ~ '^[A-HJ-NP-Z2-9]{10}$'),
	CONSTRAINT "invitation_codes_kind_valid" CHECK ("invitation_codes"."kind" in ('usage', 'time', 'permanent')),
	CONSTRAINT "invitation_codes_limits" CHECK (("invitation_codes"."kind" = 'usage' and "invitation_codes"."max_uses" is not null and "invitation_codes"."max_uses" between 1 and 10000 and "invitation_codes"."expires_at" is null) or ("invitation_codes"."kind" = 'time' and "invitation_codes"."max_uses" is null and "invitation_codes"."expires_at" is not null and "invitation_codes"."expires_at" between 0 and 9007199254740991) or ("invitation_codes"."kind" = 'permanent' and "invitation_codes"."max_uses" is null and "invitation_codes"."expires_at" is null)),
	CONSTRAINT "invitation_codes_used_count_valid" CHECK ("invitation_codes"."used_count" >= 0 and ("invitation_codes"."max_uses" is null or "invitation_codes"."used_count" <= "invitation_codes"."max_uses")),
	CONSTRAINT "invitation_codes_created_at_safe" CHECK ("invitation_codes"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "invitation_codes_revoked_at_safe" CHECK ("invitation_codes"."revoked_at" is null or "invitation_codes"."revoked_at" between 0 and 9007199254740991)
);
