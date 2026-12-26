ALTER TABLE accounts
  ADD COLUMN session_epoch bigint NOT NULL DEFAULT 0,
  ADD COLUMN browser_epoch bigint NOT NULL DEFAULT 0,
  ADD COLUMN browser_id text;
--> statement-breakpoint

ALTER TABLE accounts
  ADD CONSTRAINT accounts_session_epoch_safe
    CHECK (session_epoch BETWEEN 0 AND 9007199254740991),
  ADD CONSTRAINT accounts_browser_epoch_safe
    CHECK (browser_epoch BETWEEN 0 AND 9007199254740991),
  ADD CONSTRAINT accounts_browser_id_valid
    CHECK (
      browser_id IS NULL
      OR browser_id ~ '^[A-Za-z0-9_-]{16,128}$'
    );

--> statement-breakpoint

ALTER TABLE ai_presets
  ADD COLUMN row_version bigint NOT NULL DEFAULT 1;
--> statement-breakpoint

ALTER TABLE ai_presets
  ADD CONSTRAINT ai_presets_row_version_safe
    CHECK (row_version BETWEEN 1 AND 9007199254740991);
--> statement-breakpoint

ALTER TABLE ai_trial_config
  ADD COLUMN config_version bigint NOT NULL DEFAULT 1;
--> statement-breakpoint

ALTER TABLE ai_trial_config
  ADD CONSTRAINT ai_trial_config_version_safe
    CHECK (config_version BETWEEN 1 AND 9007199254740991);
--> statement-breakpoint

ALTER TABLE account_ai_trial_usage
  ADD COLUMN reset_generation bigint NOT NULL DEFAULT 0;
--> statement-breakpoint

ALTER TABLE account_ai_trial_usage
  ADD CONSTRAINT account_ai_trial_reset_generation_safe
    CHECK (reset_generation BETWEEN 0 AND 9007199254740991);

--> statement-breakpoint

UPDATE registration_subjects AS s
SET expires_at = NULL
WHERE s.state = 'bound'
  AND s.expires_at IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM accounts AS a
    WHERE a.id = s.account_id
  );

--> statement-breakpoint

CREATE TABLE ai_trial_attempts (
  attempt_id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  period_key text NOT NULL,
  reset_generation bigint NOT NULL,
  config_version bigint NOT NULL,
  preset_id text NOT NULL,
  preset_revision bigint NOT NULL,

  state text NOT NULL
    CONSTRAINT ai_trial_attempt_state CHECK (state IN ('reserved', 'dispatched', 'settled', 'cancelled')),

  input_tokens bigint NOT NULL DEFAULT 0,
  cached_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,

  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,

  CONSTRAINT ai_trial_attempt_reset CHECK (reset_generation >= 0),
  CONSTRAINT ai_trial_attempt_config CHECK (config_version >= 1),
  CONSTRAINT ai_trial_attempt_preset CHECK (preset_revision >= 1),
  CONSTRAINT ai_trial_attempt_input CHECK (input_tokens >= 0),
  CONSTRAINT ai_trial_attempt_cached CHECK (cached_tokens >= 0),
  CONSTRAINT ai_trial_attempt_output CHECK (output_tokens >= 0),
  CONSTRAINT ai_trial_attempt_created CHECK (created_at BETWEEN 0 AND 9007199254740991),
  CONSTRAINT ai_trial_attempt_updated CHECK (updated_at BETWEEN created_at AND 9007199254740991)
);
--> statement-breakpoint

CREATE INDEX ai_trial_attempts_account_period_idx
  ON ai_trial_attempts(account_id, period_key);
--> statement-breakpoint

CREATE INDEX ai_trial_attempts_pending_idx
  ON ai_trial_attempts(state, updated_at)
  WHERE state IN ('reserved', 'dispatched');
