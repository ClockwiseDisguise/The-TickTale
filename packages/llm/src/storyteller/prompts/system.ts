import { loadStorytellerPromptText } from '../content.js';

export const STORYTELLER_PROMPT_TEXT = loadStorytellerPromptText();
export const STORYTELLER_PROMPT_VERSION = STORYTELLER_PROMPT_TEXT.protocolVersion;
export const STORYTELLER_SYSTEM_PROMPT = STORYTELLER_PROMPT_TEXT.system;
