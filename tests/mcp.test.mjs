import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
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
});

test("The offline renderer normalizes scenes exactly like the server", async () => {
  const { outputFiles } = await build({
    entryPoints: ["server/scene.ts"], bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent"
  });
  const { diagram, normalize } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
  for (const name of ["agents", "prefill", "kv-cache", "network"]) {
    const file = `examples/${name}.json`;
    const python = execFileSync("python3", ["-c",
      "import json,sys;sys.path.insert(0,'skills/animate-system/scripts');from render import normalize;" +
      "print(json.dumps(normalize(json.load(open(sys.argv[1]))),separators=(',',':'),ensure_ascii=False))", file
    ], { encoding: "utf8" }).trim();
    const server = JSON.stringify(normalize(diagram.parse(JSON.parse(await readFile(file, "utf8")))));
    assert.equal(python, server, name);
  }
  // The same broken scenes that tests/test_plugin.py rejects.
  const base = JSON.parse(await readFile("examples/network.json", "utf8"));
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
    const scene = structuredClone(base);
    change(scene);
    assert.throws(() => normalize(diagram.parse(scene)), undefined, `case ${index}`);
  });
});
