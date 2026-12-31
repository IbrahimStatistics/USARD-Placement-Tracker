// The theme switch animation. Pinned to one commit so a library update cannot
// change the live site without us choosing it.
//
// Contract with app.js:
//   initThemeFx({ selector, setTheme })  - set up the switch
//   isThemeFxActive()                    - true when the effect drives the toggle,
//                                          so the header must not toggle by itself
//
// Nothing here may throw while loading. A module that fails to link stops app.js
// and the whole page renders blank, which is exactly what happened before.

const CDN = "https://cdn.jsdelivr.net/gh/SiddDevZ/theme-fx@1e4bc8b27f0e9c7e1ba8c450c3d0b3049199e0b0/src";

const WARM_MS = 2500;  // let the page capture finish before animating at all
const STALL_MS = 12000; // a run that has not landed the theme by now is stuck

let active = false;
let controller = null;
let running = false;

// While the effect runs, the page is being painted over by a full-screen canvas.
// Two things in this site cost a lot during that: 22 backdrop blurs and two
// infinite background animations. Neither is visible under the goo, so both stop.
function busy(on) {
  document.documentElement.classList.toggle("theme-fx-running", on);
}

// The effect draws a full-page capture through WebGL. On a weak phone that is a
// slideshow, so it simply does not run there and the site's own cross-fade does.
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

// A stalled run leaves its canvas behind and the library's state busy, so remount
// rather than wait: the next tap then animates normally.
function recover(selector, setTheme, wanted) {
  for (const canvas of document.querySelectorAll("canvas")) {
    if (canvas.style.zIndex === "2147483000") canvas.remove();
  }
  try { controller?.destroy(); } catch { /* ignore */ }
  controller = null;
  running = false;
  busy(false);
  if (setTheme) setTheme(wanted);
  start(selector, setTheme);
}

// Watch the theme itself, not the promise: the effect's promise settles at once
// and tells you nothing about whether the animation finished.
function watch(selector, setTheme) {
  const before = document.documentElement.getAttribute("data-theme");
  const started = performance.now();
  const wanted = before === "dark" ? "light" : "dark";
  const tick = () => {
    if (document.documentElement.getAttribute("data-theme") !== before) {
      running = false;
      busy(false);
      return;
    }
    if (performance.now() - started > STALL_MS) {
      recover(selector, setTheme, wanted);
      return;
    }
    setTimeout(tick, 200);
  };
  setTimeout(tick, 300);
}

export function isThemeFxActive() {
  return active;
}

function start(selector, setTheme) {
  if (controller) return;
  Promise.all([import(`${CDN}/index.js`), import(`${CDN}/venom.js`)])
    .then(([fx, venom]) => {
      // hold() is what switches the library's pointerdown "peek" on. Leaving it
      // empty keeps every run on one path - click, play, finish - which is what
      // stops the effect needing a second tap.
      const effect = { ...venom.default, hold() {} };
      controller = fx.themeSwitch(selector, {
        effect,
        // the site keeps its theme in data-theme, not in a class
        attribute: "data-theme",
        speed: 1,
        flip: (dark) => setTheme(dark ? "dark" : "light"),
      });

      // Observe only: the library plays the effect, this just starts the watchdog.
      document.addEventListener(
        "click",
        (event) => {
          if (!active || running) return;
          const target = event.target instanceof Element ? event.target : null;
          if (!target || !target.closest(selector)) return;
          running = true;
          busy(true);
          watch(selector, setTheme);
        },
        true
      );

      // Only now is the effect worth playing: before this the page has not been
      // captured, so a click would tear at nothing and look broken.
      setTimeout(() => {
        active = true;
      }, WARM_MS);
    })
    .catch(() => {
      // CDN unreachable: active stays false and the header's own toggle keeps
      // working, so the button is never dead.
      active = false;
      controller = null;
    });
}

export async function initThemeFx({ selector, setTheme } = {}) {
  try {
    if (!selector || typeof setTheme !== "function") return false;
    if (controller) return false;
    if (!canAffordIt() || !hasWebGL2Float()) return false;
    start(selector, setTheme);
    return true;
  } catch {
    active = false;
    return false;
  }
}
