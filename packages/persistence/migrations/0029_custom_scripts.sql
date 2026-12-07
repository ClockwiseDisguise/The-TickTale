CREATE TABLE "custom_script_refs" (
	"script_id" text NOT NULL,
	"account_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "custom_script_refs_script_id_account_id_pk" PRIMARY KEY("script_id","account_id"),
	CONSTRAINT "custom_script_refs_created_at_safe" CHECK ("custom_script_refs"."created_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "custom_scripts" (
	"id" text PRIMARY KEY NOT NULL,
	"creator_account_id" text NOT NULL,
	"name" text NOT NULL,
	"roles" jsonb NOT NULL,
	"min_players" integer NOT NULL,
	"max_players" integer NOT NULL,
	"derived_from_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "custom_scripts_name_length" CHECK (char_length("custom_scripts"."name") between 1 and 64),
	CONSTRAINT "custom_scripts_roles_array" CHECK (jsonb_typeof("custom_scripts"."roles") = 'array' and jsonb_array_length("custom_scripts"."roles") between 1 and 100),
	CONSTRAINT "custom_scripts_min_players" CHECK ("custom_scripts"."min_players" between 5 and 15),
	CONSTRAINT "custom_scripts_max_players" CHECK ("custom_scripts"."max_players" between 5 and 15 and "custom_scripts"."min_players" <= "custom_scripts"."max_players"),
	CONSTRAINT "custom_scripts_created_at_safe" CHECK ("custom_scripts"."created_at" between 0 and 9007199254740991),
	CONSTRAINT "custom_scripts_updated_at_safe" CHECK ("custom_scripts"."updated_at" between "custom_scripts"."created_at" and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "custom_script_refs" ADD CONSTRAINT "custom_script_refs_script_id_custom_scripts_id_fk" FOREIGN KEY ("script_id") REFERENCES "public"."custom_scripts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "custom_script_refs_account_created_idx" ON "custom_script_refs" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "custom_scripts_creator_idx" ON "custom_scripts" USING btree ("creator_account_id");