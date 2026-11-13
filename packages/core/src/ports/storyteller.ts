import type { StorytellerDecider } from '../storyteller/decision-point.js';
/** Generic adjudication port. Character policy constructs its questions. */
export interface Storyteller extends StorytellerDecider {}
