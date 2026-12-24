import { describe, expect, it } from "vitest";
import { analyzePresentation, countPresentationWords, PRESENTATION_TARGET_WPM } from "../../apps/web/src/lib/presentation";

describe("presentation metrics", () => {
  it("counts words including contractions", () => {
    expect(countPresentationWords("Hello, everyone! Today's topic isn't hard.")).toBe(6);
    expect(countPresentationWords("   ")).toBe(0);
  });

  it("classifies a steady pace at the target speed", () => {
    const transcript = Array.from({ length: 130 }, () => "word").join(" ");
    const metrics = analyzePresentation(transcript, 60);
    expect(metrics.wordCount).toBe(130);
    expect(metrics.wpm).toBe(PRESENTATION_TARGET_WPM);
    expect(metrics.pacing).toBe("steady");
    expect(metrics.pacingLabel).toMatch(/comfortable/i);
  });

  it("classifies fast and slow paces", () => {
    const fast = analyzePresentation(Array.from({ length: 200 }, () => "word").join(" "), 60);
    expect(fast.wpm).toBe(200);
    expect(fast.pacing).toBe("fast");

    const slow = analyzePresentation(Array.from({ length: 70 }, () => "word").join(" "), 60);
    expect(slow.wpm).toBe(70);
    expect(slow.pacing).toBe("slow");
  });

  it("counts possible filler words and phrases", () => {
    const transcript = "Um, I think you know this is, like, basically ready. Uh, it is kind of short.";
    const metrics = analyzePresentation(transcript, 10);
    const words = Object.fromEntries(metrics.fillers.map((item) => [item.word, item.count]));
    expect(words.um).toBe(1);
    expect(words.uh).toBe(1);
    expect(words["you know"]).toBe(1);
    expect(words.like).toBe(1);
    expect(words.basically).toBe(1);
    expect(words["kind of"]).toBe(1);
    expect(metrics.fillerTotal).toBe(6);
    expect(metrics.fillerRate).toBeGreaterThan(0);
    expect(metrics.fillers[0].count).toBeGreaterThanOrEqual(metrics.fillers[metrics.fillers.length - 1].count);
  });

  it("returns an unknown pace for a sample that is too short", () => {
    const metrics = analyzePresentation("Hello everyone", 2);
    expect(metrics.pacing).toBe("unknown");
    expect(metrics.pacingLabel).toMatch(/too short/i);
    expect(metrics.wpm).toBe(60);
  });
});
