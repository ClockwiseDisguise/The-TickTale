CREATE TABLE "account_script_preferences" (
	"account_id" text PRIMARY KEY NOT NULL,
	"favorites" text[] NOT NULL,
	"pinned" text[] NOT NULL,
	CONSTRAINT "account_script_preferences_pins" CHECK (cardinality("account_script_preferences"."pinned") <= 6 and "account_script_preferences"."pinned" <@ "account_script_preferences"."favorites")
);
--> statement-breakpoint
ALTER TABLE "account_script_preferences" ADD CONSTRAINT "account_script_preferences_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;