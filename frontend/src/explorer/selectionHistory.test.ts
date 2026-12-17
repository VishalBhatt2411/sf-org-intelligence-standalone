import { describe, expect, it } from "vitest";
import { backTarget, currentOf, goBack, pushSelection, startHistory } from "./selectionHistory";

describe("selectionHistory", () => {
  it("starts on the anchor, which has nowhere to go back to", () => {
    const h = startHistory("album");
    expect(currentOf(h)).toBe("album");
    expect(backTarget(h)).toBeNull();
  });

  it("remembers where you came from as you select cards", () => {
    const h = pushSelection(pushSelection(startHistory("album"), "user"), "account");
    expect(currentOf(h)).toBe("account");
    expect(backTarget(h)).toBe("user");
  });

  it("goBack steps one selection back, and stops at the anchor", () => {
    let h = pushSelection(pushSelection(startHistory("album"), "user"), "account");
    h = goBack(h);
    expect(currentOf(h)).toBe("user");
    h = goBack(goBack(h));
    expect(currentOf(h)).toBe("album");
    expect(backTarget(h)).toBeNull();
  });

  it("ignores re-selecting what is already shown", () => {
    const h = startHistory("album");
    expect(pushSelection(h, "album")).toBe(h);
  });

  it("selecting an earlier entry again folds the path back instead of looping", () => {
    const h = pushSelection(pushSelection(startHistory("album"), "user"), "album");
    expect(h).toEqual(["album"]);
  });

  it("keeps the history bounded", () => {
    let h = startHistory("a0");
    for (let i = 1; i < 100; i++) h = pushSelection(h, `a${i}`);
    expect(h.length).toBeLessThanOrEqual(30);
    expect(currentOf(h)).toBe("a99");
    expect(h[0]).toBe("a0");
  });
});
