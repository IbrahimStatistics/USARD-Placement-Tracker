// The theme switch animation. Pinned to one commit so a library update cannot
// change the live site without us choosing it.
const CDN = "https://cdn.jsdelivr.net/gh/SiddDevZ/theme-fx@1e4bc8b27f0e9c7e1ba8c450c3d0b3049199e0b0/src";

let active = false;
let controller = null;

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

export function isThemeFxActive() {
  return active;
}

export async function initThemeFx({ selector, setTheme }) {
  if (controller || !hasWebGL2Float()) return false;
  try {
    const [fx, effect] = await Promise.all([
      import(`${CDN}/index.js`),
      import(`${CDN}/venom.js`),
    ]);
    controller = fx.themeSwitch(selector, {
      effect: effect.default,
      attribute: "data-theme",
      speed: 1,
      flip: (dark) => setTheme(dark ? "dark" : "light"),
    });
    active = true;
    return true;
  } catch {
    active = false;
    controller = null;
    return false;
  }
}
