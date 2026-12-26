ALTER TABLE game_records ADD COLUMN interruption_reason text;
--> statement-breakpoint
ALTER TABLE game_records ADD CONSTRAINT game_records_interruption_reason_valid CHECK (
  interruption_reason IS NULL OR (status = 'interrupted' AND interruption_reason IN (
    'guest-exit', 'guest-expired', 'restart', 'save-switch', 'save-delete', 'server-restart', 'error'
  ))
);
