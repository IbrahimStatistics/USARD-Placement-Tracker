// One shared "a search is running" signal for the whole page.
//
// Both the desktop filter field and the phone search panel drive it, and it is
// driven by the request itself: it starts when the fetch goes out and ends when
// the response (or the error) lands. Nothing here is a timer that fakes progress.
//
// A fast answer should not blink: the working state only becomes visible after
// 180ms in flight, and once it is visible it stays for at least 260ms so it reads
// as a state rather than a flicker.

const REVEAL_AFTER_MS = 180;
const MIN_VISIBLE_MS = 260;

let inFlight = 0;
let revealTimer = 0;
let clearTimer = 0;
let shownAt = 0;

function root() {
  return document.documentElement;
}

export function beginSearchBusy() {
  inFlight += 1;
  if (inFlight > 1) return;
  clearTimeout(clearTimer);
  clearTimeout(revealTimer);
  revealTimer = window.setTimeout(() => {
    if (inFlight > 0) {
      shownAt = performance.now();
      root().classList.add("is-search-busy");
    }
  }, REVEAL_AFTER_MS);
}

export function endSearchBusy() {
  if (inFlight > 0) inFlight -= 1;
  if (inFlight > 0) return;
  clearTimeout(revealTimer);
  if (!root().classList.contains("is-search-busy")) return;
  const heldFor = performance.now() - shownAt;
  const wait = Math.max(0, MIN_VISIBLE_MS - heldFor);
  clearTimeout(clearTimer);
  clearTimer = window.setTimeout(() => {
    if (inFlight === 0) root().classList.remove("is-search-busy");
  }, wait);
}

export function resetSearchBusy() {
  inFlight = 0;
  clearTimeout(revealTimer);
  clearTimeout(clearTimer);
  root().classList.remove("is-search-busy");
}
