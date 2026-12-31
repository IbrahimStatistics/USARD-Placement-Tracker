// Theme switch for the placement tracker, hardened so every tap works.
//
// The library is lovely but has three rough edges on a live site:
//   1. it starts a "peek" on pointerdown and hands it over to the click, so a tap
//      that does not land as a clean click can leave the effect half-started;
//   2. the first run needs a screenshot of the page, and a click that arrives
//      before that screenshot exists animates with nothing to tear;
//   3. if a run ever fails to finish, the library's internal state stays busy and
//      later clicks only reverse a dead run - which is what "click a couple of
//      times" feels like.
//
// So: no peek, no animation until the page has been captured, a watchdog that
// remounts the switch if a run stalls, and an instant flip whenever the effect is
// not ready. The button is never dead and never needs a second tap.
//
// The library owns the animation click. This file only decides, before the click
// reaches it, whether to animate or to flip instantly.

const CDN = "https://cdn.jsdelivr.net/gh/SiddDevZ/theme-fx@1e4bc8b27f0e9c7e1ba8c450c3d0b3049199e0b0/src";
const KEY = "theme";
const STALL_MS = 12000;  // a run that has not landed the theme by now is stuck
const WARM_MS = 2500;    // let the page capture finish before animating at all

const root = document.documentElement;
const button = document.querySelector("#theme");   // replace with the real selector
const isDark = () => root.classList.contains("dark");
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function setTheme(dark) {
  root.classList.toggle("dark", dark);
  try {
    localStorage.setItem(KEY, dark ? "dark" : "light");
  } catch {}
  // the rest of the site listens to this: icon swap, chart colours, anything else
  document.dispatchEvent(new CustomEvent("themechange", { detail: { dark } }));
}

let themeSwitch = null;   // the library's entry point, once it has loaded
let effect = null;        // the effect object, without its peek
let fx = null;            // the live switch
let armed = false;        // worth animating yet
let running = false;      // our own guard, independent of the library's

function mount() {
  if (!themeSwitch || !button) return;
  fx?.destroy();
  fx = themeSwitch(button, { effect, flip: setTheme });
}

// a stalled run leaves its canvas behind and its state busy
function recover(expected) {
  for (const c of document.querySelectorAll("canvas")) {
    if (c.style.zIndex === "2147483000") c.remove();
  }
  mount();                 // fresh state, so the next tap animates normally
  setTheme(expected);
  running = false;
}

// Watch the theme itself, not the promise: the effect's promise resolves at once.
function watch(expected) {
  const started = performance.now();
  const tick = () => {
    if (isDark() === expected) {
      running = false;
      return;
    }
    if (performance.now() - started > STALL_MS) {
      recover(expected);
      return;
    }
    setTimeout(tick, 200);
  };
  setTimeout(tick, 300);
}

if (button) {
  button.addEventListener("click", (event) => {
    // animate: let the click carry on to the library's own listener
    if (fx && armed && !running && !calm()) {
      running = true;
      watch(!isDark());
      return;
    }

    // everything else: flip now and keep the click away from the library
    event.preventDefault();
    event.stopPropagation();
    if (!running) setTheme(!isDark());
  });
}

function load() {
  Promise.all([import(`${CDN}/index.js`), import(`${CDN}/venom.js`)])
    .then(([{ themeSwitch: create }, { default: venom }]) => {
      themeSwitch = create;
      // hold() is what switches the pointerdown peek on. Leaving it empty keeps
      // every run on one deterministic path: click, play, finish.
      effect = { ...venom, hold() {} };
      mount();
      setTimeout(() => (armed = true), WARM_MS);
    })
    .catch(() => {
      // CDN unreachable: the instant flip above keeps the button working
      fx = null;
    });
}

if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 1500 });
else setTimeout(load, 400);
