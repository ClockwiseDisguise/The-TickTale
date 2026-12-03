ALTER TABLE "friendships" ADD COLUMN "remark_low" text;--> statement-breakpoint
ALTER TABLE "friendships" ADD COLUMN "remark_high" text;--> statement-breakpoint
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_remark_low_length" CHECK ("friendships"."remark_low" is null or char_length("friendships"."remark_low") between 1 and 24);--> statement-breakpoint
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_remark_high_length" CHECK ("friendships"."remark_high" is null or char_length("friendships"."remark_high") between 1 and 24);