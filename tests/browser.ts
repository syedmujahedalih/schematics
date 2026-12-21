import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { chromium, webkit, type Browser, type Locator } from "playwright";
import { renderHtml } from "../server/render-html.ts";
import { diagram, normalize, type Diagram } from "../server/scene.ts";
import { loadViewerTemplate } from "../server/viewer-template.ts";

const load = async (name: string) => diagram.parse(JSON.parse(await readFile(`examples/${name}.json`, "utf8")));
const scenes = await Promise.all(["agents", "prefill", "lora", "kv-cache", "network"].map(load));
const [agents, , lora, kvCache, network] = scenes;
const template = await loadViewerTemplate();
const backgrounds = { light: "rgb(241, 246, 245)", dark: "rgb(9, 17, 22)" };

const { default: worker } = await import(new URL("../dist/worker.mjs", import.meta.url).href) as typeof import("../server/worker.ts");
const client = new Client({ name:"schematics-browser-tests", version:"1" });
const endpoint = process.env.TEST_MCP_URL;
await client.connect(new StreamableHTTPClientTransport(new URL(endpoint ?? "http://localhost/mcp"), endpoint ? {} : {
  fetch: async (url, init) => worker.fetch(new Request(url, init))
}));
const {widget, loraResult, cacheResult} = await (async () => {
  try {
    const render = (await client.listTools()).tools.find(tool => tool.name === "render_diagram");
    const resource = render?._meta?.ui as { resourceUri?: string } | undefined;
    assert.ok(resource?.resourceUri);
    const { contents: [asset] } = await client.readResource({ uri:resource.resourceUri });
    assert.equal(asset.mimeType, "text/html;profile=mcp-app");
    assert.ok("text" in asset);
    const renderScene = async (scene: Diagram) => {
      const result = CallToolResultSchema.parse(await client.callTool({name:"render_diagram",arguments:{scene}}));
      assert.ok(!result.isError);
      assert.deepEqual(result.structuredContent?.scene, scene);
      return result;
    };
    return {widget:asset.text, loraResult:await renderScene(lora), cacheResult:await renderScene(kvCache)};
  } finally {
    await client.close();
  }
})();

const host = `
<style>body {margin:0}</style>
<iframe title="Schematics" sandbox="allow-scripts" style="border:0"></iframe>
<script>
const frame = document.querySelector("iframe");
const child = frame.contentWindow;
const downloads = {};
let ready = false;
let containerDimensions;
function send(message) {
  child.postMessage({jsonrpc:"2.0", ...message}, "*");
}
function size(width, height) {
  frame.width = width;
  frame.height = height;
  containerDimensions = {width, maxHeight:height};
  if (ready) send({method:"ui/notifications/host-context-changed",params:{containerDimensions}});
}
function show(scene) {
  showResult({content:[],structuredContent:{scene}});
}
function showResult(result) {
  send({method:"ui/notifications/tool-result",params:result});
}
window.addEventListener("message", ({data,source}) => {
  if (source !== child) return;
  if (data.method === "ui/initialize") {
    send({id:data.id,result:{protocolVersion:data.params.protocolVersion,hostInfo:{name:"test",version:"1"},
      hostCapabilities:{downloadFile:{}},hostContext:{theme:"light",displayMode:"inline",containerDimensions}}});
  } else if (data.method === "ui/notifications/initialized") {
    ready = true;
  } else if (data.method === "ui/download-file") {
    const resource = data.params.contents[0].resource;
    downloads[resource.mimeType] = resource.text;
    send({id:data.id,result:{}});
  }
});
</script>
`;

function denseScene(): Diagram {
  const nodes = Array.from({length:9}, (_, index) => ({
    id: `component-${index}`, label: `Component ${index} name`, detail: `Details for component ${index}`
  }));
  const links = nodes.slice(1).map(node => [nodes[0].id, node.id]);
  return {
    title: "A dense system trace with long component names", nodes,
    steps: Array.from({length:40}, (_, index) => ({text:`Narrated step ${index + 1} across several components.`,links}))
  };
}

function snapshot(canvas: Locator) {
  return canvas.evaluate(async (element: HTMLCanvasElement) => {
    for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
    return element.toDataURL();
  });
}

async function checkRedraw(canvas: Locator, before: string) {
  assert.ok(await canvas.evaluate((element: HTMLCanvasElement, previous) => new Promise(resolve => {
    const deadline = performance.now() + 2500;
    function check(now: number) {
      if (element.toDataURL() !== previous) resolve(true);
      else if (now >= deadline) resolve(false);
      else requestAnimationFrame(check);
    }
    requestAnimationFrame(check);
  }), before));
}

async function checkStandalone(browser: Browser, scene: Diagram, width: number) {
  const theme = width === 375 ? "light" : "dark";
  const page = await browser.newPage({ viewport: {width,height:820}, reducedMotion: "reduce", colorScheme: theme });
  try {
    const errors: string[] = [];
    const requests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => requests.push(request.url()));
    await page.setContent(renderHtml(template, normalize(scene)));
    const view = page.getByLabel("View", {exact:true});
    if ("presentation" in scene && scene.presentation?.view === "layered") {
      assert.equal(await view.inputValue(), "layered");
      assert.equal(await page.locator("#layered .layer button").count(), scene.nodes.length);
      await view.selectOption("isometric");
    }
    const canvas = page.locator("#space canvas");
    assert.equal(await page.locator("#play").innerText(), "Play");
    await page.getByRole("button", {name:"Next step"}).click();
    assert.match(await page.locator("#status").innerText(), /2 \/ /u);
    const beforeTheme = await snapshot(canvas);
    assert.equal(await page.locator("body").evaluate(body => getComputedStyle(body).backgroundColor), backgrounds[theme]);
    const nextTheme = theme === "light" ? "dark" : "light";
    await page.emulateMedia({colorScheme:nextTheme});
    await checkRedraw(canvas,beforeTheme);
    assert.equal(await page.locator("body").evaluate(body => getComputedStyle(body).backgroundColor), backgrounds[nextTheme]);
    assert.match(await page.locator("#status").innerText(), /2 \/ /u);
    assert.equal(await page.locator("#play").innerText(), "Play");
    const node = page.locator(".node").first();
    await node.click();
    assert.equal(await page.locator("#status").textContent(), await node.textContent());
    const beforeRotation = await snapshot(canvas);
    await canvas.press("ArrowRight");
    await checkRedraw(canvas,beforeRotation);
    assert.deepEqual([errors,requests], [[],[]]);
  } finally {
    await page.close();
  }
}

async function checkEmbedded(browser: Browser, width: number, height: number, hasTouch: boolean) {
  const page = await browser.newPage({
    viewport:{width,height}, deviceScaleFactor:hasTouch ? 3 : 1, hasTouch, reducedMotion:"reduce", colorScheme:"dark"
  });
  try {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(5500);
    await page.setContent(host);
    await page.evaluate(([w,h,html]) => { size(w,h); frame.srcdoc=html; }, [width,height,widget] as const);
    await page.waitForFunction(() => ready);
    const card = page.frameLocator("iframe");
    const next = card.getByRole("button",{name:"Next step"});
    const status = card.locator("#status");
    const view = card.getByLabel("View",{exact:true});

    await page.evaluate(showScene => show(showScene), agents);
    await card.getByRole("heading",{name:agents.title}).waitFor();
    assert.equal(await card.locator("body").evaluate(body => getComputedStyle(body).backgroundColor), backgrounds.light);
    assert.equal(await view.isVisible(), false);
    await next.click();
    assert.equal(await status.innerText(), `STEP 2 / ${agents.steps.length}`);

    await page.evaluate(result => showResult(result), loraResult);
    await card.getByRole("heading",{name:lora.title}).waitFor();
    assert.doesNotMatch(await card.locator("header").innerText(), /system trace/iu);
    assert.equal(await view.inputValue(), "layered");
    assert.ok(await card.getByText("A 8×4096 · B 4096×8", {exact:true}).isVisible());
    assert.ok(await card.locator("#layered").evaluate(stage => {
      const bounds = stage.getBoundingClientRect();
      return Array.from(stage.querySelectorAll("button"), button => button.getBoundingClientRect())
        .every(label => label.left >= bounds.left && label.right <= bounds.right && label.bottom <= bounds.bottom);
    }));
    await next.click();
    assert.equal(await status.innerText(), "STEP 2 / 3");
    assert.equal(await card.locator("#layered .layer button.active").count(), 4);
    await view.selectOption("isometric");
    assert.ok(await card.locator("#space").isVisible());
    assert.equal(await status.innerText(), "STEP 2 / 3");
    await view.selectOption("layered");
    assert.ok(await card.locator("#layered").isVisible());
    assert.equal(await status.innerText(), "STEP 2 / 3");

    if (width === 390) {
      const canvas = card.locator("#layered canvas:visible");
      const before = await snapshot(canvas);
      await page.evaluate(() => send({method:"ui/notifications/host-context-changed",params:{theme:"dark"}}));
      await checkRedraw(canvas,before);
      assert.equal(await status.innerText(), "STEP 2 / 3");
      await card.getByRole("button",{name:"Save HTML"}).click();
      await card.getByRole("button",{name:"Save JSON"}).click();
      await page.waitForFunction(() => Object.keys(downloads).length === 2);
      const files = await page.evaluate(() => downloads);
      assert.deepEqual(JSON.parse(files["application/json"]), lora);
      assert.equal(files["text/html"], renderHtml(template, normalize(lora)));
      await page.evaluate(result => showResult(result), cacheResult);
      await card.getByRole("heading",{name:kvCache.title}).waitFor();
      assert.ok(await card.locator(".legend").isVisible());
      assert.equal(await view.isVisible(), false);
      await next.click();
      assert.match(await status.innerText(), /^STEP 2 \/ /u);
    }

    const dense = denseScene();
    await page.evaluate(showScene => show(showScene), dense);
    await card.getByRole("heading",{name:dense.title}).waitFor();
    const dimensions = await card.locator("main").evaluate(async main => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return { width: main.clientWidth, scrollWidth: main.scrollWidth, height: main.clientHeight };
    });
    assert.ok(dimensions.scrollWidth <= dimensions.width && dimensions.height <= height, JSON.stringify(dimensions));
    if (hasTouch) {
      assert.ok((await next.boundingBox())!.height >= 44);
      await card.getByLabel("Go to step").selectOption("39");
      assert.equal(await status.innerText(), "STEP 40 / 40");
      await card.getByLabel("Inspect component").selectOption("8");
      assert.equal(await card.locator("p").innerText(), "Details for component 8");
      await card.getByLabel("Go to step").selectOption("3");
    } else {
      await card.getByRole("button",{name:"Step 4. Narrated step 4",exact:false}).click();
    }
    await page.evaluate(w => size(Math.max(320,w - 40),360),width);
    assert.ok(await card.locator("main").evaluate(main => new Promise(resolve => {
      const deadline = performance.now() + 2500;
      function check(now: number) {
        if (main.style.getPropertyValue("--host-height") === "360px" && main.scrollWidth <= main.clientWidth) resolve(true);
        else if (now >= deadline) resolve(false);
        else requestAnimationFrame(check);
      }
      requestAnimationFrame(check);
    })));
    assert.equal(await status.innerText(), "STEP 4 / 40");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkSoftwareProjection(browser: Browser) {
  const page = await browser.newPage({viewport:{width:320,height:640},reducedMotion:"reduce"});
  try {
    const html = renderHtml(template, normalize(lora)).replace(
      '<script id="schematics-renderer">',
      `<script>
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
          return kind === "webgl2" ? null : originalGetContext.call(this, kind, ...options);
        };
      </script><script id="schematics-renderer">`
    );
    await page.setContent(html);
    const surface = page.locator("#layered canvas:visible");
    assert.ok(await surface.evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value > 0)));
    const before = await snapshot(surface);
    await page.getByRole("button",{name:"Next step"}).click();
    await checkRedraw(surface, before);
    assert.equal(await page.locator("#status").innerText(), "STEP 2 / 3");
  } finally {
    await page.close();
  }
}

async function checkStackPlayback(browser: Browser, scene: Diagram) {
  const page = await browser.newPage({ viewport:{width:390,height:820}, reducedMotion:"reduce", hasTouch:true });
  try {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setContent(renderHtml(template, normalize(scene)));
    await page.locator(".legend").waitFor();
    const canvas = page.locator("#space canvas");
    const start = await snapshot(canvas);
    for (const [index, step] of scene.steps.entries()) {
      await page.getByLabel("Go to step").selectOption(String(index));
      assert.equal(await page.locator("section p").textContent(), step.text);
    }
    await checkRedraw(canvas, start);
    assert.equal(await page.locator("#labels .node").count(), scene.nodes.length);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// These names belong to the sandboxed host fixture.
declare const frame: HTMLIFrameElement;
declare const ready: boolean;
declare const downloads: Record<string, string>;
declare function size(width: number, height: number): void;
declare function show(scene: Diagram): void;
declare function showResult(result: CallToolResult): void;
declare function send(message: object): void;

for (const engine of [chromium, webkit]) {
  test(engine.name(), async t => {
    const browser = await engine.launch({
      executablePath: engine === chromium ? process.env.CHROMIUM_PATH : undefined
    });
    t.after(() => browser.close());
    await t.test("draws the layered scene without WebGL2", () => checkSoftwareProjection(browser));
    for (const scene of [kvCache, network]) {
      await t.test(`${scene.title} complete stack playback`, () => checkStackPlayback(browser, scene));
    }
    if (engine === chromium) {
      for (const scene of scenes) {
        for (const width of [375,980]) {
          await t.test(`${scene.title} offline at ${width}px`, () => checkStandalone(browser, scene, width));
        }
      }
    }
    for (const [width,height,touch] of [[320,550,true],[390,600,true],[430,650,true],[568,320,true],[768,720,true],[1280,860,false]] as const) {
      await t.test(`embedded viewer at ${width}×${height}`, () => checkEmbedded(browser, width, height, touch));
    }
  });
}
