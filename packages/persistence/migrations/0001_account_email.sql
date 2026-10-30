ALTER TABLE "accounts" ADD COLUMN "email" varchar(254) NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_email_unique" UNIQUE("email");--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_email_canonical" CHECK ("accounts"."email" = lower("accounts"."email") and char_length("accounts"."email") between 3 and 254);