import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../dist/worker.mjs";

const scene = JSON.parse(await readFile("examples/agents.json", "utf8"));
const endpoint = new URL(process.env.TEST_MCP_URL || "http://localhost/mcp");

test("MCP session and viewer", async t => {
  const transport = new StreamableHTTPClientTransport(endpoint, process.env.TEST_MCP_URL ? {} : {
    fetch: async (url, init) => worker.fetch(new Request(url, init))
  });
  const client = new Client({ name: "schematics-test", version: "1" });
  await client.connect(transport);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  const render = tools.find(tool => tool.name === "render_diagram");
  const uri = render._meta.ui.resourceUri;
  assert.equal(tools.filter(tool => tool._meta?.ui).length, 1);
  const { contents } = await client.readResource({ uri });
  assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
  assert.match(contents[0].text, /<canvas/);
  const call = (name, args) => client.callTool({ name, arguments: { scene, ...args } });
  const original = await call("render_diagram");
  assert.deepEqual(original.structuredContent.scene, scene);
  const changed = await call("update_scene", { node: "lead", label: "Scheduler" });
  assert.equal(changed.structuredContent.scene.nodes[0].label, "Scheduler");
  const retried = await call("simulate_scenario", { first: 2, last: 3, retries: 2 });
  assert.equal(retried.structuredContent.scene.steps.length, scene.steps.length + 4);
  assert.match(retried.structuredContent.scene.steps[3].text, /^Retry 1/);
  const full = structuredClone(scene);
  full.steps[0].text = "x".repeat(220);
  full.steps[1].text = "y".repeat(208) + "🚀" + "z".repeat(10);
  const accepted = await call("render_diagram", { scene: full });
  assert.ok(accepted.structuredContent, "Full-length input should render");
  const replay = await call("simulate_scenario", {
    scene: accepted.structuredContent.scene, first: 1, last: 2, retries: 1
  });
  assert.ok(replay.structuredContent, "Full-length input should support retries");
  const steps = replay.structuredContent.scene.steps;
  assert.deepEqual(steps.slice(0, 2), full.steps.slice(0, 2));
  assert.equal(steps[2].text, "Retry 1 · " + "x".repeat(209) + "…");
  assert.equal(steps[3].text, "Retry 1 · " + "y".repeat(208) + "…");
  assert.ok((await call("render_diagram", replay.structuredContent)).structuredContent);

  const invalid = { ...scene, steps: [{ text: "bad", links: [["lead", "unknown"]] }] };
  assert.equal((await call("render_diagram", { scene: invalid })).isError, true);
  assert.equal((await call("simulate_scenario", { first: 4, last: 2, retries: 1 })).isError, true);
  assert.equal((await call("render_diagram")).structuredContent.scene.nodes[0].label, "Orchestrator");
});

test("Reject unexpected browser origins and oversized input", async () => {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const send = (body, extras) => worker.fetch(new Request(endpoint, {
    method: "POST", body, headers: { ...headers, ...extras }
  }));
  assert.equal((await send("{}", { origin: "https://example.org" })).status, 403);
  assert.equal((await send("a".repeat(131073))).status, 413);
});

test("Layered scenes render, edit and replay", async t => {
  const transport = new StreamableHTTPClientTransport(endpoint, process.env.TEST_MCP_URL ? {} : {
    fetch: async (url, init) => worker.fetch(new Request(url, init))
  });
  const client = new Client({ name: "schematics-test", version: "1" });
  await client.connect(transport);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  for (const tool of tools) {
    for (const schema of [tool.inputSchema, tool.outputSchema]) {
      const layered = schema.properties.scene.anyOf.find(scene => scene.properties.layout?.const === "stack");
      const link = layered.properties.steps.items.properties.links.items;
      assert.equal(link.items.type, "string", `${tool.name} publishes a portable link schema`);
      assert.equal(link.minItems, 2);
      assert.equal(link.maxItems, 3);
    }
  }
  const stack = JSON.parse(await readFile("examples/kv-cache.json", "utf8"));
  const call = (name, args) => client.callTool({ name, arguments: { scene: stack, ...args } });
  assert.deepEqual((await call("render_diagram")).structuredContent.scene, stack);
  const renamed = await call("update_scene", { node: "pool", label: "Free blocks" });
  assert.equal(renamed.structuredContent.scene.nodes.find(n => n.id === "pool").label, "Free blocks");
  const replay = await call("simulate_scenario", { first: 15, last: 16, retries: 1 });
  const steps = replay.structuredContent.scene.steps;
  assert.equal(steps.length, stack.steps.length + 2);
  assert.deepEqual(steps[16].paint, stack.steps[14].paint);
  const broken = structuredClone(stack);
  broken.steps[0].paint = [{ cells: [0, 3], state: "unknown" }];
  assert.equal((await call("render_diagram", { scene: broken })).isError, true);
  broken.steps[0] = { ...stack.steps[0], links: [[...stack.steps[0].links[0], "waiting"]] };
  assert.equal((await call("render_diagram", { scene: broken })).isError, true);
});

test("The offline renderer validates, normalizes and embeds scenes", async () => {
  const { validate, render } = await import("../skills/animate-system/scripts/render.mjs");
  const { outputFiles } = await build({
    entryPoints: ["server/scene.ts"], bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent"
  });
  const { diagram, normalize } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
  const assets = new URL("../skills/animate-system/assets/", import.meta.url);
  const load = async name => JSON.parse(await readFile(`examples/${name}.json`, "utf8"));
  for (const name of ["agents", "prefill", "kv-cache", "network"]) {
    const example = await load(name);
    const html = render(example, assets);
    const embedded = JSON.parse(html.match(/id="data">(.*?)<\/script>/s)[1]);
    assert.deepEqual(embedded, normalize(diagram.parse(example)), name);
  }

  // Hub scenes: parallel links, a repeated round trip, and the same output as before layouts.
  const hub = validate(scene);
  assert.deepEqual(Object.keys(hub), ["title", "nodes", "edges", "steps"]);
  assert.ok(hub.steps.every(step => Object.keys(step).join() === "text,active"));
  assert.equal(hub.steps[3].active.length, 2);
  assert.deepEqual(hub.steps[3].active, hub.steps[7].active);
  for (const links of [[["issue", "unknown"]], [["issue", "issue"]], [], [["lead", "issue"], ["lead", "issue"]]]) {
    assert.throws(() => validate({ ...scene, steps: [{ text: "Bad", links }] }), undefined, JSON.stringify(links));
  }
  const twins = structuredClone(scene);
  twins.nodes[0].id = "worker";
  assert.throws(() => validate(twins));

  // Scene text is data: it can't close the script tag or expand a template slot.
  const hostile = { ...scene, title: "</script><script>alert(1)</script>@@APP@@" };
  const html = render(hostile, assets);
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("\\u003c/script>"));
  assert.ok(html.includes("@@APP@@"));

  // Layered scenes: defaults and broken scenes.
  const kv = validate(await load("kv-cache"));
  assert.deepEqual(kv.stack.lanes, ["K", "V"]);
  assert.equal(kv.stack.group, 4);
  assert.ok(kv.steps.some(step => step.blocked.length));
  const base = await load("network");
  const cases = [
    s => s.steps[0].paint[0].state = "unknown", s => s.steps[0].paint[0].base = [0, 1],
    s => s.steps[0].paint[0].cells = [0, 10], s => s.steps[0].paint[0].layers = [1, 5],
    s => s.nodes[0].layer = 1, s => s.nodes[5].place = "stack", s => s.nodes[1].layer = 3,
    s => s.nodes.push(...[0, 1].map(i => ({ id: "x" + i, label: "X", detail: "X", place: "front" }))),
    s => delete s.stack.transcript, s => s.steps[0].rows = { app: [["a"]] },
    s => s.steps[0].links[0].push("stuck"), s => delete s.stack.slots,
    s => s.stack.states.push({ id: "clear", label: "Clear", color: "blue" }), s => s.steps[0].exit = 10,
    s => s.stack.groupLabel = "page", s => s.layout = "grid"
  ];
  cases.forEach((change, index) => {
    const broken = structuredClone(base);
    change(broken);
    assert.throws(() => validate(broken), undefined, `case ${index}`);
  });
});

test("The offline renderer's command line", () => {
  const cli = (...args) => execFileSync("node", ["skills/animate-system/scripts/render.mjs", ...args], { encoding: "utf8", stdio: "pipe" });
  assert.equal(cli("examples/network.json", "--check").trim(), "Valid scene");
  assert.throws(() => cli("examples/network.json", "out.txt"), /\.html output/);
  assert.throws(() => cli("examples/network.json"), /\.html output/);
});

test("The offline renderer ships Zod's license notice", () => {
  assert.equal(readFileSync("skills/animate-system/scripts/zod-LICENSE.txt", "utf8"),
    readFileSync("node_modules/zod/LICENSE", "utf8"));
  assert.match(readFileSync("skills/animate-system/scripts/render.mjs", "utf8"), /zod-LICENSE\.txt/);
});

test("The offline renderer runs through symlinked paths", t => {
  // A symlinked skill directory, and a symlinked temporary directory like macOS's /var.
  const real = mkdtempSync(join(tmpdir(), "schematics-"));
  t.after(() => rmSync(real, { recursive: true, force: true }));
  mkdirSync(join(real, "out"));
  symlinkSync(resolve("skills/animate-system"), join(real, "skill"), "dir");
  symlinkSync(join(real, "out"), join(real, "linked"), "dir");
  const output = join(real, "linked", "network.html");
  const printed = execFileSync("node", [join(real, "skill", "scripts", "render.mjs"), "examples/network.json", output],
    { encoding: "utf8", stdio: "pipe" });
  assert.equal(printed.trim(), output);
  assert.match(readFileSync(join(real, "out", "network.html"), "utf8"), /<script type="application\/json" id="data">/);
});

test("Rate-limit tool calls per batch and keep discovery available", async () => {
  let units = 0;
  const env = {
    MCP_TOOL_LIMIT: {
      async limit({ key, delta }) {
        assert.equal(key, "schematics:tool-calls");
        units += delta;
        return { success: units <= 3 };
      }
    }
  };
  const send = body => worker.fetch(new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", accept: "application/json, text/event-stream" },
    body: typeof body === "string" ? body : JSON.stringify(body)
  }), env);
  const rpc = (id, method, params = {}) => ({ jsonrpc: "2.0", id, method, params });
  const render = id => rpc(id, "tools/call", { name: "render_diagram", arguments: { scene } });
  const initialize = rpc(1, "initialize", {
    protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" }
  });
  assert.equal((await send(initialize)).status, 200);

  const batch = await send([render(2), rpc(3, "tools/list"), render(4)]);
  assert.equal(batch.status, 200);
  assert.equal((await batch.json()).length, 3);
  assert.equal(units, 2);
  assert.equal((await send(render(5))).status, 200);

  const limited = await send(render("limited-call"));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  const error = await limited.json();
  assert.equal(error.id, "limited-call");
  assert.equal(error.error.code, -32029);

  const discovery = await send(rpc(6, "tools/list"));
  assert.equal(discovery.status, 200);
  const { result: { tools } } = await discovery.json();
  const uri = tools.find(tool => tool.name === "render_diagram")._meta.ui.resourceUri;
  const viewer = await send(rpc(7, "resources/read", { uri }));
  assert.equal((await viewer.json()).result.contents[0].mimeType, "text/html;profile=mcp-app");
  assert.equal((await send(initialize)).status, 200);
  assert.equal((await worker.fetch(new Request("http://localhost/health"), env)).status, 200);
  assert.equal((await send("{")).status, 400);
  assert.equal((await send("a".repeat(131073))).status, 413);
  assert.equal(units, 4);
});
