import test from "node:test";
import assert from "node:assert/strict";
import { SHEET_DISMISS_PX, SWIPE_DESTINATIONS, evaluateSheetDrag, evaluateSwipe, shouldDismissSheet } from "../public/js/components/swipe.js";

test("swipe gesture rules enforce threshold, ratio, edge guard, and non-wrapping ends", () => {
  assert.deepEqual(
    SWIPE_DESTINATIONS.map((d) => d.href),
    ["/", "/students", "/companies", "/timeline", "/about"]
  );

  // Valid swipe left: Overview -> Students
  const next = evaluateSwipe({ x: 260, y: 300 }, { x: 160, y: 310 }, { currentIndex: 0, viewportW: 375 });
  assert.equal(next.action, "navigate");
  assert.equal(next.direction, "next");
  assert.equal(next.target.href, "/students");

  // Valid swipe right: Students -> Overview
  const prev = evaluateSwipe({ x: 120, y: 300 }, { x: 240, y: 320 }, { currentIndex: 1, viewportW: 375 });
  assert.equal(prev.action, "navigate");
  assert.equal(prev.direction, "prev");
  assert.equal(prev.target.href, "/");

  // Clamped at both ends (no wrap)
  assert.equal(evaluateSwipe({ x: 120, y: 300 }, { x: 260, y: 300 }, { currentIndex: 0, viewportW: 375 }).reason, "start");
  assert.equal(evaluateSwipe({ x: 260, y: 300 }, { x: 100, y: 300 }, { currentIndex: 4, viewportW: 375 }).reason, "end");

  // Too short (< 60px)
  assert.equal(evaluateSwipe({ x: 200, y: 300 }, { x: 145, y: 300 }, { currentIndex: 1, viewportW: 375 }).reason, "short");

  // Too vertical (< 1.5x horizontal/vertical ratio)
  assert.equal(evaluateSwipe({ x: 220, y: 200 }, { x: 140, y: 270 }, { currentIndex: 1, viewportW: 375 }).reason, "vertical");

  // Left and right 24px edge guard
  assert.equal(evaluateSwipe({ x: 12, y: 300 }, { x: 160, y: 300 }, { currentIndex: 1, viewportW: 375 }).reason, "edge");
  assert.equal(evaluateSwipe({ x: 360, y: 300 }, { x: 160, y: 300 }, { currentIndex: 1, viewportW: 375 }).reason, "edge");

  // Unsupported route index
  assert.equal(evaluateSwipe({ x: 220, y: 300 }, { x: 100, y: 300 }, { currentIndex: -1, viewportW: 375 }).reason, "unsupported-route");
});

test("sheet drag follows a downward pull and dismisses only past the threshold", () => {
  assert.equal(SHEET_DISMISS_PX, 96);

  const pull = evaluateSheetDrag({ x: 100, y: 200 }, { x: 104, y: 260 });
  assert.equal(pull.action, "drag");
  assert.equal(pull.dy, 60);

  // Upward and sideways gestures belong to the scroll or the page, not the sheet.
  assert.equal(evaluateSheetDrag({ x: 100, y: 200 }, { x: 100, y: 150 }).reason, "up");
  assert.equal(evaluateSheetDrag({ x: 100, y: 200 }, { x: 260, y: 220 }).reason, "horizontal");

  // A quarter of the sheet or 96px, whichever is larger.
  assert.equal(shouldDismissSheet(120, 400), true);
  assert.equal(shouldDismissSheet(80, 400), false);
  assert.equal(shouldDismissSheet(80, 200), false);
  assert.equal(shouldDismissSheet(100, 200), true);
  assert.equal(shouldDismissSheet(-10, 200), false);
});
