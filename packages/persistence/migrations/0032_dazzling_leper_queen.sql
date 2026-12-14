CREATE TABLE "registration_subjects" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text,
	"plugin_id" text NOT NULL,
	"plugin_version" text NOT NULL,
	"subject_digest" text NOT NULL,
	"state" text NOT NULL,
	"expires_at" bigint,
	"created_at" bigint NOT NULL,
	CONSTRAINT "registration_subjects_account_id_unique" UNIQUE("account_id"),
	CONSTRAINT "registration_subjects_plugin_id_format" CHECK ("registration_subjects"."plugin_id" ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
	CONSTRAINT "registration_subjects_subject_digest_format" CHECK ("registration_subjects"."subject_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "registration_subjects_state_valid" CHECK ("registration_subjects"."state" in ('pending', 'bound')),
	CONSTRAINT "registration_subjects_state_account" CHECK (("registration_subjects"."state" = 'pending' and "registration_subjects"."account_id" is null and "registration_subjects"."expires_at" is not null) or ("registration_subjects"."state" = 'bound' and "registration_subjects"."account_id" is not null)),
	CONSTRAINT "registration_subjects_expires_at_safe" CHECK ("registration_subjects"."expires_at" is null or "registration_subjects"."expires_at" between 0 and 9007199254740991),
	CONSTRAINT "registration_subjects_created_at_safe" CHECK ("registration_subjects"."created_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "registration_subjects_subject_idx" ON "registration_subjects" USING btree ("plugin_id","subject_digest");