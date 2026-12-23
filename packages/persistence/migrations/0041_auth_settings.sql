CREATE TABLE "auth_settings" (
  "id" text PRIMARY KEY NOT NULL,
  "captcha_enabled" boolean DEFAULT true NOT NULL,
  "updated_at" bigint NOT NULL,
  "updated_by" text NOT NULL,
  CONSTRAINT "auth_settings_id_singleton" CHECK ("id" = 'default'),
  CONSTRAINT "auth_settings_updated_at_safe" CHECK ("updated_at" BETWEEN 0 AND 9007199254740991)
);
