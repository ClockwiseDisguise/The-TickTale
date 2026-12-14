CREATE TABLE "admission_plugin_states" (
	"plugin_id" text PRIMARY KEY NOT NULL,
	"disabled_at" bigint,
	"updated_at" bigint NOT NULL,
	"updated_by" text,
	CONSTRAINT "admission_plugin_states_plugin_id_format" CHECK ("admission_plugin_states"."plugin_id" ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
	CONSTRAINT "admission_plugin_states_disabled_at_safe" CHECK ("admission_plugin_states"."disabled_at" is null or "admission_plugin_states"."disabled_at" between 0 and 9007199254740991),
	CONSTRAINT "admission_plugin_states_updated_at_safe" CHECK ("admission_plugin_states"."updated_at" between 0 and 9007199254740991)
);
