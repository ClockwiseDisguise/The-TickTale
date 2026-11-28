import { RoomError } from './errors.js';

const AI_SPEECH_PRESETS = ['brisk', 'balanced', 'relaxed'] as const;
export type AiSpeechPreset = (typeof AI_SPEECH_PRESETS)[number];

export interface AiSpeechGapRange {
  readonly minSeconds: number;
  readonly maxSeconds: number;
}

export interface AiSpeechConfig {
  readonly preset: AiSpeechPreset;
  readonly publicGap?: AiSpeechGapRange;
  readonly ambientGap?: AiSpeechGapRange;
}

export const DEFAULT_AI_SPEECH_CONFIG: AiSpeechConfig = Object.freeze({ preset: 'balanced' });

function validGap(gap: AiSpeechGapRange | undefined): boolean {
  return gap === undefined || (Number.isFinite(gap?.minSeconds) && Number.isFinite(gap.maxSeconds)
    && gap.minSeconds >= 0.5 && gap.minSeconds <= gap.maxSeconds && gap.maxSeconds <= 30);
}

export function assertAiSpeechConfig(config: AiSpeechConfig): void {
  if (!config || !AI_SPEECH_PRESETS.includes(config.preset) || !validGap(config.publicGap) || !validGap(config.ambientGap)) {
    throw new RoomError('invalid-configuration', 'AI 发言节奏配置无效');
  }
}

function copyGap({ minSeconds, maxSeconds }: AiSpeechGapRange): AiSpeechGapRange {
  return { minSeconds, maxSeconds };
}

export function copyAiSpeechConfig(config: AiSpeechConfig = DEFAULT_AI_SPEECH_CONFIG): AiSpeechConfig {
  return {
    preset: config.preset,
    ...(config.publicGap ? { publicGap: copyGap(config.publicGap) } : {}),
    ...(config.ambientGap ? { ambientGap: copyGap(config.ambientGap) } : {}),
  };
}

function sameGap(left: AiSpeechGapRange | undefined, right: AiSpeechGapRange | undefined): boolean {
  return left?.minSeconds === right?.minSeconds && left?.maxSeconds === right?.maxSeconds;
}

export function sameAiSpeechConfig(left: AiSpeechConfig, right: AiSpeechConfig): boolean {
  return left.preset === right.preset && sameGap(left.publicGap, right.publicGap) && sameGap(left.ambientGap, right.ambientGap);
}
