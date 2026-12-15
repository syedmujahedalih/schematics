import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
