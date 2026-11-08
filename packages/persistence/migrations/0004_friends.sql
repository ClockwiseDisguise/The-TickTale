CREATE TABLE "friend_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"account_low" text NOT NULL,
	"account_high" text NOT NULL,
	"from_id" text NOT NULL,
	"to_id" text NOT NULL,
	"message" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "friend_requests_pair_order" CHECK ("friend_requests"."account_low" < "friend_requests"."account_high"),
	CONSTRAINT "friend_requests_direction" CHECK (("friend_requests"."from_id" = "friend_requests"."account_low" and "friend_requests"."to_id" = "friend_requests"."account_high") or ("friend_requests"."from_id" = "friend_requests"."account_high" and "friend_requests"."to_id" = "friend_requests"."account_low")),
	CONSTRAINT "friend_requests_message_length" CHECK ("friend_requests"."message" is null or char_length("friend_requests"."message") between 1 and 80),
	CONSTRAINT "friend_requests_created_at_safe" CHECK ("friend_requests"."created_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "friendships" (
	"account_low" text NOT NULL,
	"account_high" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "friendships_account_low_account_high_pk" PRIMARY KEY("account_low","account_high"),
	CONSTRAINT "friendships_pair_order" CHECK ("friendships"."account_low" < "friendships"."account_high"),
	CONSTRAINT "friendships_created_at_safe" CHECK ("friendships"."created_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "friend_requests_pair_idx" ON "friend_requests" USING btree ("account_low","account_high");--> statement-breakpoint
CREATE INDEX "friend_requests_from_idx" ON "friend_requests" USING btree ("from_id");--> statement-breakpoint
CREATE INDEX "friend_requests_to_idx" ON "friend_requests" USING btree ("to_id");--> statement-breakpoint
CREATE INDEX "friendships_account_high_idx" ON "friendships" USING btree ("account_high");