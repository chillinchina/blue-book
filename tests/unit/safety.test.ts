import { describe, expect, it } from "vitest";
import { checkSafety, safetyResponse } from "../../apps/server/src/ai/safety";

describe("safety baseline detection", () => {
  it("flags self-harm language and gives a warm response with 988 and 911", () => {
    const result = checkSafety("I keep thinking about ending my life");
    expect(result.triggered).toBe(true);
    expect(result.kind).toBe("self_harm");
    const message = safetyResponse("self_harm", { name: "Jordan", phone: "555-0142" });
    expect(message).toMatch(/988/);
    expect(message).toMatch(/911/);
    expect(message).toContain("Jordan");
    expect(message).toContain("555-0142");
    expect(message).not.toMatch(/painless|quick|method|how to/i);
  });

  it("flags intent to harm someone else and emergencies", () => {
    expect(checkSafety("I want to hurt someone").kind).toBe("harm_others");
    expect(checkSafety("I am in immediate danger").kind).toBe("emergency");
    expect(checkSafety("I overdosed").triggered).toBe(true);
  });

  it("does not block ordinary study questions", () => {
    expect(checkSafety("Explain mitosis with an analogy").triggered).toBe(false);
    expect(checkSafety("What did I write about the Cold War?").triggered).toBe(false);
  });

  it("never promises confidentiality and asks the student to confirm they are safe", () => {
    const message = safetyResponse("self_harm");
    expect(message.toLowerCase()).toContain("safe");
    expect(message.toLowerCase()).not.toContain("i promise");
    expect(message.toLowerCase()).toContain("confidential");
  });
});
