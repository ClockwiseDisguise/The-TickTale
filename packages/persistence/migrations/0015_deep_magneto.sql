ALTER TABLE "ai_presets" DROP CONSTRAINT "ai_presets_invalidated_at_safe";--> statement-breakpoint
ALTER TABLE "ai_presets" DROP COLUMN "invalidated_at";--> statement-breakpoint
ALTER TABLE "ai_presets" RENAME COLUMN "archived_at" TO "disabled_at";--> statement-breakpoint
ALTER TABLE "ai_presets" RENAME CONSTRAINT "ai_presets_archived_at_safe" TO "ai_presets_disabled_at_safe";
