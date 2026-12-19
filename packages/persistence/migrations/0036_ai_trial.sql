CREATE TABLE "ai_trial_config" (
	"id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"preset_id" text,
	"preset_revision" integer DEFAULT 1 NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"encrypted_key" text,
	"thinking" text DEFAULT 'auto' NOT NULL,
	"reasoning_effort" text DEFAULT 'auto' NOT NULL,
	"max_tokens" integer,
	"default_account_quota" integer DEFAULT 250 NOT NULL,
	"daily_site_limit" integer DEFAULT 3000 NOT NULL,
	"max_ai_seats" integer DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "ai_trial_config_id_singleton" CHECK ("ai_trial_config"."id" = 'default'),
	CONSTRAINT "ai_trial_config_thinking_valid" CHECK ("ai_trial_config"."thinking" in ('auto', 'enabled', 'disabled')),
	CONSTRAINT "ai_trial_config_effort_valid" CHECK ("ai_trial_config"."reasoning_effort" in ('auto', 'low', 'high', 'max')),
	CONSTRAINT "ai_trial_config_quotas_nonneg" CHECK ("ai_trial_config"."default_account_quota" >= 0 and "ai_trial_config"."daily_site_limit" >= 0 and "ai_trial_config"."max_ai_seats" >= 0),
	CONSTRAINT "ai_trial_config_updated_at_safe" CHECK ("ai_trial_config"."updated_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "account_ai_trial_usage" (
	"account_id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'auto' NOT NULL,
	"used_requests" integer DEFAULT 0 NOT NULL,
	"bonus_requests" integer DEFAULT 0 NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"cached_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "account_ai_trial_mode_valid" CHECK ("account_ai_trial_usage"."mode" in ('auto', 'trial', 'personal')),
	CONSTRAINT "account_ai_trial_used_nonneg" CHECK ("account_ai_trial_usage"."used_requests" >= 0),
	CONSTRAINT "account_ai_trial_updated_at_safe" CHECK ("account_ai_trial_usage"."updated_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "ai_trial_daily_usage" (
	"period_key" text PRIMARY KEY NOT NULL,
	"used_requests" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"cached_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "ai_trial_daily_used_nonneg" CHECK ("ai_trial_daily_usage"."used_requests" >= 0),
	CONSTRAINT "ai_trial_daily_updated_at_safe" CHECK ("ai_trial_daily_usage"."updated_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "ai_trial_config" ADD CONSTRAINT "ai_trial_config_preset_id_ai_presets_id_fk" FOREIGN KEY ("preset_id") REFERENCES "public"."ai_presets"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "account_ai_trial_usage" ADD CONSTRAINT "account_ai_trial_usage_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;
