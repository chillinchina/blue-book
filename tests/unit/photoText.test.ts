import { describe, expect, it } from "vitest";
import { PHOTO_TEXT_LIMIT, appendPhotoText, combinePhotoText } from "../../apps/web/src/lib/photoText";

describe("photo text helpers", () => {
  it("combines text from several photos in order with a blank line", () => {
    expect(combinePhotoText(["  Page one text.  ", "Page two text.", "Page three text."])).toBe(
      "Page one text.\n\nPage two text.\n\nPage three text.",
    );
  });

  it("skips empty and repeated text from photos", () => {
    expect(combinePhotoText(["", "   ", "Same text.", "Same text.", "Other text."])).toBe("Same text.\n\nOther text.");
  });

  it("adds photo text below text already in the box", () => {
    expect(appendPhotoText("Typed notes.", "Photo one.")).toBe("Typed notes.\n\nPhoto one.");
    expect(appendPhotoText("Typed notes.\n\nPhoto one.", "Photo two.")).toBe("Typed notes.\n\nPhoto one.\n\nPhoto two.");
  });

  it("uses the photo text alone when the box is empty or holds the same text", () => {
    expect(appendPhotoText("", " Photo text. ")).toBe("Photo text.");
    expect(appendPhotoText("Photo text.", "Photo text.")).toBe("Photo text.");
    expect(appendPhotoText("Keep me.", "  ")).toBe("Keep me.");
  });

  it("keeps the combined text under the text box limit", () => {
    const long = "x".repeat(PHOTO_TEXT_LIMIT);
    expect(appendPhotoText(long, "more text").length).toBe(PHOTO_TEXT_LIMIT);
  });
});
