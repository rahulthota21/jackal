/** Swipe and pull thresholds. Keep vertical scrolling untouched until the direction is clear. */
export function isArchiveSwipe(dx: number, dy: number): boolean { return dx > 90 && dx > Math.abs(dy) * 1.8; }
export function isRefreshPull(dx: number, dy: number, atTop: boolean): boolean { return atTop && dy > 100 && dy > Math.abs(dx) * 2; }
