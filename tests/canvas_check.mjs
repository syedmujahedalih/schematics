// Optional headless check of the viewer without a browser. It runs three.js and viewer.js in a
// Node VM with a Skia canvas and a small DOM shim, steps through every example, plays each one
// to the end, and fails on exceptions or on component labels hidden by collisions.
// Labels are positioned from estimated text widths, so a real browser can differ slightly.
//
//   npm install --no-save @napi-rs/canvas
//   node tests/canvas_check.mjs [png-directory]
//
// With a directory, it also saves a PNG of each example's middle step at each size and theme.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { build } from "esbuild";
import { createCanvas, Path2D } from "@napi-rs/canvas";

const ROOT = path.resolve(import.meta.dirname, "..");
const ASSETS = path.join(ROOT, "skills/animate-system/assets");
// Desktop, the chat widget on a 375 px phone, and the saved page on the same phone, whose
// margins leave 343 px for the diagram.
const SIZES = [[980, 568], [375, 290], [343, 290]];
const measure = createCanvas(4, 4).getContext("2d");

class ClassList {
  constructor() { this.names = new Set(); }
  toggle(name, on = !this.names.has(name)) { on ? this.names.add(name) : this.names.delete(name); return on; }
  contains(name) { return this.names.has(name); }
}

function mount(data, width, height, theme) {
  class El {
    constructor(tag) {
      Object.assign(this, { tagName: tag, children: [], style: {}, dataset: {}, attrs: {}, text: "", className: "" });
      this.classList = new ClassList();
    }
    append(...items) { this.children.push(...items); }
    replaceChildren() { this.children = []; }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    getAttribute(key) { return this.attrs[key]; }
    get textContent() { return this.text + this.children.map(c => typeof c === "string" ? c : c.textContent).join(""); }
    set textContent(value) { this.text = String(value); this.children = []; }
    // Matches .node: clamp(10px, 1.5vw, 13px) monospace, with narrower padding below 550px.
    get offsetWidth() {
      measure.font = Math.min(13, Math.max(10, width * .015)) + "px monospace";
      return Math.round(measure.measureText(this.textContent).width + (width <= 550 ? 8 : 16) + 2);
    }
    // The legend wraps 11px items in rows of 15px.
    get offsetHeight() {
      if (this.className !== "legend") return 20;
      measure.font = "11px sans-serif";
      let x = 0, lines = 1;
      for (const item of this.children) {
        const w = measure.measureText(item.textContent).width + 26;
        if (x + w > width && x > 0) { lines++; x = 0; }
        x += w;
      }
      return lines * 15;
    }
  }
  let real = createCanvas(4, 4), context = real.getContext("2d");
  const canvas = new El("canvas");
  const resize = (w, h) => { real = createCanvas(w, h); context = real.getContext("2d"); };
  Object.defineProperty(canvas, "width", { get: () => real.width, set: w => resize(w, real.height) });
  Object.defineProperty(canvas, "height", { get: () => real.height, set: h => resize(real.width, h) });
  canvas.getContext = () => new Proxy({}, {
    get: (_, key) => typeof context[key] === "function" ? context[key].bind(context) : context[key],
    set: (_, key, value) => { context[key] = value; return true; }
  });
  canvas.setPointerCapture = () => {};
  const space = new El("div");
  Object.defineProperties(space, { clientWidth: { get: () => width }, clientHeight: { get: () => height } });
  const script = new El("script");
  script.textContent = JSON.stringify(data);
  const els = { canvas, "#space": space, "#data": script };
  for (const key of ["h1", "#labels", "#status", "p", "#play", "#steps", "#prev", "#next", "#overview", "#reset"]) {
    els[key] = new El(key.startsWith("#") ? "div" : key);
  }
  let pending = null, now = 1000;
  const sandbox = {
    AbortController, EventTarget, performance, setTimeout, clearTimeout, Path2D, console, devicePixelRatio: 2,
    document: {
      createElement: tag => new El(tag), addEventListener() {}, removeEventListener() {}, hidden: false, title: "",
      documentElement: { dataset: { theme } },
      querySelector: selector => { if (!(selector in els)) throw new Error("Missing " + selector); return els[selector]; }
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: callback => { pending = callback; return 1; },
    cancelAnimationFrame: () => { pending = null; },
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} }
  };
  sandbox.window = sandbox.self = sandbox;
  vm.createContext(sandbox);
  for (const file of ["three.js", "viewer.js"]) vm.runInContext(fs.readFileSync(path.join(ASSETS, file), "utf8"), sandbox);
  const advance = (ms = 23) => { now += ms; if (pending) { const callback = pending; pending = null; callback(now); } };
  const hidden = () => els["#labels"].children
    .filter(b => b.className === "node" && b.classList.contains("minor")).map(b => b.textContent);
  return { els, advance, hidden, canvas: () => real };
}

function snapshot(view, file, width, height, theme) {
  const real = view.canvas(), scale = real.width / width;
  const out = createCanvas(real.width, real.height), g = out.getContext("2d");
  g.fillStyle = theme === "light" ? "#f1f6f5" : "#091116";
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(real, 0, 0);
  g.textAlign = "center"; g.textBaseline = "middle";
  g.font = Math.round(Math.min(13, Math.max(10, width * .015)) * scale) + "px monospace";
  for (const b of view.els["#labels"].children) {
    if (b.className !== "node" || b.classList.contains("minor")) continue;
    const x = parseFloat(b.style.left) * scale, y = parseFloat(b.style.top) * scale;
    g.fillStyle = theme === "light" ? "#172c35" : "#c6dbe5";
    g.fillText(b.textContent, x, y);
  }
  fs.writeFileSync(file, out.toBuffer("image/png"));
}

const { outputFiles } = await build({
  entryPoints: [path.join(ROOT, "server/scene.ts")], bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent"
});
const { diagram, normalize } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
const pngs = process.argv[2];
if (pngs) fs.mkdirSync(pngs, { recursive: true });
let failed = false;
for (const name of fs.readdirSync(path.join(ROOT, "examples")).filter(f => f.endsWith(".json")).sort()) {
  const data = normalize(diagram.parse(JSON.parse(fs.readFileSync(path.join(ROOT, "examples", name), "utf8"))));
  for (const [width, height] of SIZES) for (const theme of ["dark", "light"]) {
    const where = `${name} ${width}x${height} ${theme}`;
    try {
      const view = mount(data, width, height, theme);
      const { els, advance, hidden } = view;
      advance(16);
      const steps = els["#steps"].children, missing = new Set(hidden());
      steps.forEach((button, index) => {
        button.onclick();
        for (let k = 0; k < 30; k++) advance();
        hidden().forEach(label => missing.add(`${label} at step ${index + 1}`));
      });
      if (pngs) {
        steps[Math.floor(steps.length / 2)].onclick();
        for (let k = 0; k < 30; k++) advance();
        snapshot(view, path.join(pngs, `${path.basename(name, ".json")}-${width}-${theme}.png`), width, height, theme);
      }
      if (missing.size) throw new Error("Hidden labels: " + [...missing].join(", "));
      // Once per example, play from the first step until every step has shown. The viewer
      // advances at most 65 ms per frame, so larger jumps would not play any faster.
      if (width === SIZES[0][0] && theme === "dark") {
        steps[0].onclick(); els["#play"].onclick();
        const seen = new Set();
        for (let k = 0; k < 40 * 1000 / 65 * steps.length && seen.size < steps.length; k++) {
          advance(65);
          seen.add(els["#status"].textContent.split(" · ")[0]);
        }
        if (seen.size < steps.length) throw new Error(`Playback reached ${seen.size} of ${steps.length} steps`);
      }
      console.log(where, "passed");
    } catch (error) {
      failed = true;
      console.error(where, "failed:", error.message.slice(0, 300));
    }
  }
}
process.exit(failed ? 1 : 0);
