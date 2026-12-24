import type { SpeechScore } from "./types";

export function editDistance(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/**
 * Word-level speech scoring shared by providers that return a transcript rather
 * than phoneme scores. When no transcript is supplied, the caller's transcribe
 * callback turns the audio into one.
 */
export async function scoreSpeechByWords(input: {
  target: string;
  recognized?: string;
  label: string;
  audio?: Buffer;
  transcribe?: () => Promise<string>;
}): Promise<SpeechScore> {
  let recognized = input.recognized;
  if (!recognized && input.audio?.length && input.transcribe) {
    recognized = await input.transcribe();
  }
  const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, "").split(/\s+/).filter(Boolean);
  const targetWords = normalize(input.target);
  const spokenWords = normalize(recognized ?? "");
  const scores = targetWords.map((word, index) => {
    const spoken = spokenWords[index];
    if (!spoken) return { word, score: 55 };
    if (spoken === word) return { word, score: 96 };
    const distance = editDistance([...word], [...spoken]);
    return { word, score: Math.max(30, Math.round((1 - distance / Math.max(word.length, spoken.length)) * 100)) };
  });
  const overall = scores.length > 0 ? Math.round(scores.reduce((sum, item) => sum + item.score, 0) / scores.length) : 0;
  return {
    overall,
    words: scores,
    tips: [
      `${input.label}-based scoring compares the recognized words with the target. It does not measure individual sounds.`,
      "For sound-level feedback, use a speech assessment provider that returns phoneme scores. The adapter folder is ready for one.",
      "Record in a quiet room and keep the microphone about a hand's width from your mouth.",
    ],
    providerSupportsPhonemes: false,
  };
}
