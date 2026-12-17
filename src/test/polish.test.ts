import { describe, expect, it } from "vitest";
import { isArchiveSwipe, isRefreshPull } from "@/lib/gestures";
import { DEFAULT_APPEARANCE, TEXT_SIZES } from "@/lib/appearance";
describe("polish rules", () => {
  it("uses Inter by default and exactly the requested text sizes", () => { expect(DEFAULT_APPEARANCE.ui).toBe("inter"); expect(TEXT_SIZES).toEqual({ s: 15, m: 17, l: 19 }); });
  it("archives on a right swipe, not a left swipe or vertical scroll", () => { expect(isArchiveSwipe(120, 20)).toBe(true); expect(isArchiveSwipe(-120, 0)).toBe(false); expect(isArchiveSwipe(30, 120)).toBe(false); expect(isArchiveSwipe(40, 0)).toBe(false); });
  it("refreshes on a downward pull only at the top", () => { expect(isRefreshPull(10, 120, true)).toBe(true); expect(isRefreshPull(10, 120, false)).toBe(false); expect(isRefreshPull(10, -120, true)).toBe(false); expect(isRefreshPull(100, 120, true)).toBe(false); });
});
