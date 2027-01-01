// The theme switch animation. Pinned to one commit so a library update cannot
// change the live site without us choosing it.
//
// Contract with app.js:
//   initThemeFx({ selector, setTheme })  - set up the switch
//   isThemeFxActive()                    - true when the effect drives the toggle,
//                                          so the header must not toggle by itself
//
// Nothing here may throw while loading. A module that fails to link stops app.js
// and the whole page renders blank, which is what happened before.

const CDN = "https://cdn.jsdelivr.net/gh/SiddDevZ/theme-fx@1e4bc8b27f0e9c7e1ba8c450c3d0b3049199e0b0/src";

const CANVAS_Z = "2147483000"; // the z-index the effect puts on its full-page canvas
const WARM_MS = 1500;          // how long the effect gets to load its two page captures
const PRIME_MS = 900;          // and how long those captures then get to be taken
const NO_START_MS = 3000;      // a tap with no canvas up by now did not start a run
const STALL_MS = 30000;        // a run still on screen by now is stuck, not slow
const GUARD_MS = 4000;         // the page gets its blurs back if a tap never becomes a run

let active = false;      // the effect owns the button; app.js must not toggle it too
let selector = "";       // the theme button, as a selector
let setTheme = null;     // app.js's setter: storage, the attribute and themechange
let controller = null;   // the library's handle
let run = null;          // the run our taps are currently part of
let seenCanvas = false;  // this run has had its canvas on screen
let orphanSince = 0;     // a canvas with no run behind it, and since when
let ticking = 0;         // the watchdog interval
let guard = 0;           // the blurs' own timer

const themeNow = () => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
const other = (theme) => (theme === "dark" ? "light" : "dark");
const paint = (theme) => setTheme(theme);

// The effect puts one canvas over the page while it runs and takes it away when it
// is done, so watching that canvas is the honest way to know where a run is. The
// theme cannot be watched: tapping twice turns the run round, so the theme ends
// where it started, which looks exactly like a tap that did nothing.
function liveCanvas() {
  for (const canvas of document.querySelectorAll("canvas")) {
    if (getComputedStyle(canvas).zIndex === CANVAS_Z && canvas.isConnected) return canvas;
  }
  return null;
}

function clearCanvas() {
  for (const canvas of document.querySelectorAll("canvas")) {
    if (getComputedStyle(canvas).zIndex === CANVAS_Z) canvas.remove();
  }
}

// While the effect runs, the page is painted over by a full-screen canvas. Two
// things in this site cost frames under it: 22 backdrop blurs and two endless
// background drifts. Both are invisible under the goo, so both stop for the run.
function busy(on) {
  clearTimeout(guard);
  document.documentElement.classList.toggle("theme-fx-running", on);
  if (on) {
    guard = window.setTimeout(() => {
      if (!run) document.documentElement.classList.remove("theme-fx-running");
    }, GUARD_MS);
  }
}

// The effect draws a full-page capture through WebGL. On a weak phone that is a
// slideshow, so it does not run there and the site's own cross-fade does.
function canAffordIt() {
  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 4;
  if (cores < 4 || memory < 4) return false;
  if (navigator.connection && navigator.connection.saveData) return false;
  return true;
}

function hasWebGL2Float() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true });
    if (!gl) return false;
    const ok = Boolean(
      gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")
    );
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

function settle() {
  const done = run;
  run = null;
  seenCanvas = false;
  const want = done ? (done.taps % 2 ? other(done.base) : done.base) : null;
  if (want && themeNow() !== want) paint(want);
  busy(false);
}

// A run that never ends leaves the library holding its own clock, so every later
// tap would only turn that one round and the button would be dead from then on.
// Its scroll and resize handlers finish a live run, so ask it to, then clear
// whatever it left behind. If even that does not clear it, remount.
function recover() {
  const done = run;
  run = null;
  seenCanvas = false;
  orphanSince = 0;
  try {
    window.dispatchEvent(new Event("resize"));
  } catch {
    /* ignore */
  }
  clearCanvas();
  if (liveCanvas()) {
    try {
      controller?.destroy();
    } catch {
      /* ignore */
    }
    controller = null;
    active = false;
    clearCanvas();
    mount();
  }
  if (done) {
    const want = done.taps % 2 ? other(done.base) : done.base;
    if (themeNow() !== want) paint(want);
  }
  busy(false);
}

function tick() {
  const canvas = liveCanvas();
  const now = performance.now();
  if (canvas) seenCanvas = true;
  if (!run) {
    // A canvas with no tap behind it is one whose run we are not tracking. The
    // effect removes its own canvas, so only one that outstays that is a leak.
    if (canvas) {
      orphanSince = orphanSince || now;
      if (now - orphanSince > STALL_MS) {
        orphanSince = 0;
        clearCanvas();
      }
    } else orphanSince = 0;
    return;
  }
  if (seenCanvas) {
    if (!canvas) settle();
    else if (now - run.started > STALL_MS) recover();
  } else if (now > run.deadline) {
    // the tap never put a canvas up: nothing is playing, so the tap has to land
    settle();
  }
}

function onClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  const button = target ? target.closest(selector) : null;
  if (!button) return;
  // Until the effect is primed, app.js's own handler on the button is the one that
  // should flip the theme: it is the same handler that runs when this module is not
  // there at all. isThemeFxActive() is what it asks, and it is still false here, so
  // exactly one of us acts on any given tap.
  if (!active || !controller) return;

  if (!run) {
    run = { base: themeNow(), taps: 0, started: performance.now(), deadline: 0 };
  }
  run.taps += 1;
  // a burst keeps giving the first frame more time to appear
  run.deadline = performance.now() + NO_START_MS;
  busy(true);
  // play() turns a live run round on its own, so a second tap mid-run reverses the
  // effect rather than starting a second one. It returns a promise that resolves
  // when the run ends; it never rejects, but a tap must land even if it does.
  Promise.resolve(controller.play(undefined, button)).catch(() => settle());
}

function mount() {
  if (controller) return;
  Promise.all([import(`${CDN}/index.js`), import(`${CDN}/venom.js`)])
    .then(([fx, venom]) => {
      // hold() is what switches the library's pointerdown "peek" on. The peek starts
      // a second, light-only run from the finger going down and hands it to the
      // click; with one path - tap, play, finish - there is one run to watch.
      const effect = { ...venom.default, hold() {} };
      controller = fx.themeSwitch(selector, {
        effect,
        attribute: "data-theme", // the site keeps its theme here, not in a class
        speed: 1,
        flip: (dark) => paint(dark ? "dark" : "light"),
      });
      // The library listens for its own clicks on the document and finds the button
      // by walking up from the event target. app.js's handler on the button runs
      // first and swaps the icon out, which detaches that target, so the library
      // never found its button and the tap died on the icon itself. One owner for
      // the button - this module - removes the whole class of that bug.
      try {
        controller.destroy();
      } catch {
        /* ignore */
      }
      // The effect wants a picture of the page in both themes before it is worth
      // playing; it normally takes them on hover, which a phone never sends. It
      // takes them for itself once it is warm, and a resize is what asks it to, so
      // take them now rather than on the first tap.
      const warmed = Promise.resolve(effect.warm?.()).catch(() => {});
      const deadline = new Promise((resolve) => setTimeout(resolve, WARM_MS));
      return Promise.race([warmed, deadline])
        .then(() => {
          try {
            window.dispatchEvent(new Event("resize"));
          } catch {
            /* ignore */
          }
          return new Promise((resolve) => setTimeout(resolve, PRIME_MS));
        })
        .then(() => {
          active = true;
        });
    })
    .catch(() => {
      // CDN unreachable, or the effect cannot run here: leave the button to app.js,
      // which has its own toggle and its own cross-fade, so it is never dead.
      active = false;
      controller = null;
    });
}

export function isThemeFxActive() {
  return active;
}

export async function initThemeFx(options = {}) {
  try {
    const wanted = options.selector;
    const apply = options.setTheme;
    if (!wanted || typeof apply !== "function") return false;
    if (selector) return false; // already set up
    if (!canAffordIt() || !hasWebGL2Float()) return false;
    selector = wanted;
    setTheme = apply;
    document.addEventListener("click", onClick, true);
    ticking = window.setInterval(tick, 300);
    mount();
    return true;
  } catch {
    active = false;
    return false;
  }
}
