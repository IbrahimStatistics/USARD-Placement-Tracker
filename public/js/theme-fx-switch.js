// theme-fx switch for the USARD tracker.
//
// app.js imports { initThemeFx, isThemeFxActive } from this file, so the names and
// the options below are a contract. Nothing in here may throw while loading: a
// throw stops app.js and the whole page renders blank.
//
// The site's own theme lives in data-theme on <html> and localStorage "usard-theme",
// and app.js owns both through setTheme(). So the effect never touches either - it
// calls the setter it is handed.
//
// Three rough edges in the library are handled here:
//   1. it starts a "peek" on pointerdown and hands it to the click, so a tap that
//      does not land as a clean click leaves the run half-started and later clicks
//      only reverse a dead one;
//   2. its first run needs a screenshot of the page, so a click that arrives before
//      that screenshot exists animates with nothing to tear;
//   3. if a run never finishes, the library stays busy and the switch looks dead.
//
// So: no peek, no animation until the capture has had time, a watchdog that
// remounts if a run stalls, and a plain instant toggle whenever the effect is not
// ready. The button never needs a second tap.

const CDN = "https://cdn.jsdelivr.net/gh/SiddDevZ/theme-fx@1e4bc8b27f0e9c7e1ba8c450c3d0b3049199e0b0/src";
const STALL_MS = 12000; // a run that has not changed the theme by now is stuck
const WARM_MS = 2500;   // let the page capture finish before animating at all

let create = null;   // the library's themeSwitch factory
let effect = null;   // the venom effect, with its peek switched off
let fx = null;       // the live switch
let armed = false;   // worth animating yet
let running = false; // our own guard, independent of the library's
let selector = null;
let setTheme = null;
let button = null;

/** True when the effect is in charge, so the header must not toggle by itself. */
export function isThemeFxActive() {
  return Boolean(fx && armed);
}

function findButton() {
  if (!selector) return null;
  button = document.querySelector(selector);
  return button;
}

function mount() {
  if (!create || !effect) return;
  const el = findButton();
  if (!el) return;
  try {
    fx?.destroy();
  } catch {}
  fx = create(el, {
    effect,
    // the site's own setter writes usard-theme, sets data-theme and syncs the favicon
    flip: (dark) => setTheme(dark ? "dark" : "light"),
  });
}

// A stalled run leaves its canvas behind and the library's state busy, so remount
// rather than wait for it: the next tap then animates normally.
function recover() {
  for (const canvas of document.querySelectorAll("canvas")) {
    if (canvas.style.zIndex === "2147483000") canvas.remove();
  }
  mount();
  running = false;
}

// Watch the theme itself, not the promise: the effect's promise settles at once.
function watch() {
  const before = document.documentElement.getAttribute("data-theme");
  const started = performance.now();
  const tick = () => {
    if (document.documentElement.getAttribute("data-theme") !== before) {
      running = false;
      return;
    }
    if (performance.now() - started > STALL_MS) {
      recover();
      return;
    }
    setTimeout(tick, 200);
  };
  setTimeout(tick, 300);
}

export function initThemeFx(options = {}) {
  try {
    selector = options.selector || '.site-header [data-action="theme"]';
    setTheme = typeof options.setTheme === "function" ? options.setTheme : null;
    if (!setTheme) return;

    // Observe only. The library has its own listener and plays the effect; this
    // one exists to start the watchdog and must never stop the click.
    document.addEventListener(
      "click",
      (event) => {
        if (!isThemeFxActive() || running) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target || !target.closest(selector)) return;
        running = true;
        watch();
      },
      true,
    );

    const load = () => {
      Promise.all([import(`${CDN}/index.js`), import(`${CDN}/venom.js`)])
        .then(([mod, venom]) => {
          create = mod.themeSwitch;
          // hold() is what turns the pointerdown peek on. Leaving it empty keeps
          // every run on one deterministic path: click, play, finish.
          effect = { ...venom.default, hold() {} };
          // the header is rendered on the first route, so the button may not exist
          // yet. Wait for it rather than giving up: without a button the effect
          // never activates and the switch stays an instant toggle.
          let tries = 0;
          const attach = () => {
            mount();
            if (fx) {
              setTimeout(() => {
                armed = true;
              }, WARM_MS);
              return;
            }
            if (++tries < 40) setTimeout(attach, 250);
          };
          attach();
        })
        .catch(() => {
          // CDN unreachable: isThemeFxActive stays false and the header's own
          // toggle keeps working, so the button is never dead.
          fx = null;
        });
    };

    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(load, { timeout: 1500 });
    } else {
      setTimeout(load, 400);
    }
  } catch {
    // never take the page down with it
  }
}
