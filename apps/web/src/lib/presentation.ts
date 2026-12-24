export interface FillerCount {
  word: string;
  count: number;
}

export type PacingVerdict = "slow" | "steady" | "fast" | "unknown";

export interface PresentationMetrics {
  wordCount: number;
  durationSec: number;
  wpm: number;
  fillers: FillerCount[];
  fillerTotal: number;
  /** Possible filler words per 100 words. */
  fillerRate: number;
  pacing: PacingVerdict;
  pacingLabel: string;
}

export const PRESENTATION_TARGET_WPM = 130;
export const PRESENTATION_SLOW_WPM = 110;
export const PRESENTATION_FAST_WPM = 160;

// Common filler words and phrases. Several of these ("like", "actually") can be
// real content, so the UI labels the result as possible fillers and tells the
// user to check each one in context.
const FILLER_PATTERNS: { word: string; pattern: RegExp }[] = [
  { word: "um", pattern: /\bum+\b/gi },
  { word: "uh", pattern: /\buh+\b/gi },
  { word: "erm", pattern: /\berm+\b/gi },
  { word: "like", pattern: /\blike\b/gi },
  { word: "you know", pattern: /\byou\s+know\b/gi },
  { word: "i mean", pattern: /\bi\s+mean\b/gi },
  { word: "basically", pattern: /\bbasically\b/gi },
  { word: "actually", pattern: /\bactually\b/gi },
  { word: "literally", pattern: /\bliterally\b/gi },
  { word: "sort of", pattern: /\bsort\s+of\b/gi },
  { word: "kind of", pattern: /\bkind\s+of\b/gi },
];

/** Count spoken words, including contractions and hyphenated words. */
export function countPresentationWords(text: string): number {
  return (text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/** Estimate pacing and possible filler words from a transcript and duration. */
export function analyzePresentation(transcript: string, durationSec: number): PresentationMetrics {
  const clean = transcript.trim();
  const wordCount = countPresentationWords(clean);
  const seconds = Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0;
  const wpm = seconds >= 1 && wordCount > 0 ? Math.round(wordCount / (seconds / 60)) : 0;

  const fillers = FILLER_PATTERNS.map(({ word, pattern }) => {
    pattern.lastIndex = 0;
    const matches = clean.match(pattern);
    return { word, count: matches ? matches.length : 0 };
  })
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
  const fillerTotal = fillers.reduce((sum, item) => sum + item.count, 0);
  const fillerRate = wordCount > 0 ? Math.round((fillerTotal / wordCount) * 1000) / 10 : 0;

  let pacing: PacingVerdict = "unknown";
  let pacingLabel = "Too short to judge pacing";
  if (seconds >= 5 && wordCount >= 12) {
    if (wpm < PRESENTATION_SLOW_WPM) {
      pacing = "slow";
      pacingLabel = `Slow — aim for about ${PRESENTATION_TARGET_WPM} words per minute`;
    } else if (wpm > PRESENTATION_FAST_WPM) {
      pacing = "fast";
      pacingLabel = `Fast — aim for about ${PRESENTATION_TARGET_WPM} words per minute`;
    } else {
      pacing = "steady";
      pacingLabel = `Comfortable pace — about ${PRESENTATION_TARGET_WPM} words per minute is a common target`;
    }
  }

  return { wordCount, durationSec: Math.round(seconds), wpm, fillers, fillerTotal, fillerRate, pacing, pacingLabel };
}
