-- 旧记录是累计次数，无法还原当日用量。保留空周期，首次请求从 1 开始。
ALTER TABLE "account_ai_trial_usage" ADD COLUMN "period_key" text;
