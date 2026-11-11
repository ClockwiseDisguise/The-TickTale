CREATE TABLE "account_ai_settings" (
	"account_id" text PRIMARY KEY NOT NULL,
	"payload" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "account_ai_settings_payload_nonempty" CHECK (length("account_ai_settings"."payload") > 0),
	CONSTRAINT "account_ai_settings_updated_at_safe" CHECK ("account_ai_settings"."updated_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "account_ai_settings" ADD CONSTRAINT "account_ai_settings_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;