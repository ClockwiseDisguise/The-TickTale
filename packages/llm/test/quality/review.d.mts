export interface QualityReport {
  readonly ready: boolean;
  readonly reasons: readonly string[];
  readonly cases: readonly {readonly id: string; readonly split: string;
    readonly baseline: Readonly<Record<string, number>>; readonly candidate: Readonly<Record<string, number>>}[];
}

export function summarizeReview(corpus: unknown, review: unknown, options?: { readonly corpusSha256?: string }): QualityReport;
export function corpusDigest(text: string): string;
