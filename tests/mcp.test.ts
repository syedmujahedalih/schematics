import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { diagram, hubDiagram, stackDiagram } from "../server/scene.ts";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
const { default: worker } = await import(new URL("../dist/worker.mjs", import.meta.url).href) as typeof import("../server/worker.ts");

const scene = diagram.parse(JSON.parse(await readFile("examples/agents.json", "utf8")));
const lora = hubDiagram.parse(JSON.parse(await readFile("examples/lora.json", "utf8")));
const endpoint = new URL(process.env.TEST_MCP_URL || "http://localhost/mcp");

function sceneFrom(result: Record<string, unknown>) {
  const content = result.structuredContent;
  assert.ok(!result.isError && content && typeof content === "object" && "scene" in content, "Expected a scene result");
  return diagram.parse(content.scene);
}
function viewerUri(tools: Tool[]) {
  const resource = tools.find(tool => tool.name === "render_diagram")?._meta?.ui as {resourceUri?: string} | undefined;
  assert.ok(resource?.resourceUri);
  return resource.resourceUri;
}

test("MCP session and viewer", async t => {
  const transport = new StreamableHTTPClientTransport(endpoint, process.env.TEST_MCP_URL ? {} : {
    fetch: async (url, init) => worker.fetch(new Request(url, init))
  });
  const client = new Client({ name: "schematics-test", version: "1" });
  await client.connect(transport);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  const uri = viewerUri(tools);
  assert.equal(tools.filter(tool => tool._meta?.ui).length, 1);
  const { contents } = await client.readResource({ uri });
  assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
  assert.ok("text" in contents[0]);
  assert.match(contents[0].text, /<canvas/);
  const call = (name: string, args?: Record<string, unknown>) => client.callTool({ name, arguments: { scene, ...args } });
  const original = await call("render_diagram");
  assert.deepEqual(sceneFrom(original), scene);
  const changed = await call("update_scene", { node: "lead", label: "Scheduler" });
  assert.equal(sceneFrom(changed).nodes[0].label, "Scheduler");
  const retried = await call("simulate_scenario", { first: 2, last: 3, retries: 2 });
  assert.equal(sceneFrom(retried).steps.length, scene.steps.length + 4);
  assert.match(sceneFrom(retried).steps[3].text, /^Retry 1/);
  const full = structuredClone(scene);
  full.steps[0].text = "x".repeat(220);
  full.steps[1].text = "y".repeat(208) + "🚀" + "z".repeat(10);
  const accepted = await call("render_diagram", { scene: full });
  assert.ok(accepted.structuredContent, "Full-length input should render");
  const replay = await call("simulate_scenario", {
    scene: sceneFrom(accepted), first: 1, last: 2, retries: 1
  });
  assert.ok(replay.structuredContent, "Full-length input should support retries");
  const steps = sceneFrom(replay).steps;
  assert.deepEqual(steps.slice(0, 2), full.steps.slice(0, 2));
  assert.equal(steps[2].text, "Retry 1 · " + "x".repeat(209) + "…");
  assert.equal(steps[3].text, "Retry 1 · " + "y".repeat(208) + "…");
  assert.deepEqual(sceneFrom(await call("render_diagram", { scene: sceneFrom(replay) })), sceneFrom(replay));

  const layered = await call("render_diagram", { scene: lora });
  assert.deepEqual(hubDiagram.parse(sceneFrom(layered)).presentation, lora.presentation);
  const edited = await call("update_scene", { scene: lora, node: "adapter", label: "Trainable adapter" });
  assert.deepEqual(hubDiagram.parse(sceneFrom(edited)).presentation, lora.presentation);
  const invalidLayers = structuredClone(lora);
  invalidLayers.presentation!.layers[0].push("output");
  assert.equal((await call("render_diagram", { scene: invalidLayers })).isError, true);

  const invalid = { ...scene, steps: [{ text: "bad", links: [["lead", "unknown"]] }] };
  assert.equal((await call("render_diagram", { scene: invalid })).isError, true);
  assert.equal((await call("simulate_scenario", { first: 4, last: 2, retries: 1 })).isError, true);
  assert.equal(sceneFrom(await call("render_diagram")).nodes[0].label, "Orchestrator");
});

test("Reject unexpected browser origins and oversized input", async () => {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const send = (body: string, extras?: Record<string,string>) => worker.fetch(new Request(endpoint, {
    method: "POST", body, headers: { ...headers, ...extras }
  }));
  assert.equal((await send("{}", { origin: "https://example.org" })).status, 403);
  assert.equal((await send("a".repeat(131073))).status, 413);
});

test("Stack scenes preserve state and portable links through render, edit and replay", async t => {
  const transport = new StreamableHTTPClientTransport(endpoint, process.env.TEST_MCP_URL ? {} : {
    fetch: async (url, init) => worker.fetch(new Request(url, init))
  });
  const client = new Client({ name:"schematics-stack-tests", version:"1" });
  await client.connect(transport);
  t.after(() => client.close());
  type StackLink = {items: {type: string}; minItems: number; maxItems: number};
  type PublishedSchema = {properties: {scene: {anyOf: Array<{properties: {
    layout?: {const: string}; steps: {items: {properties: {links: {items: StackLink}}}};
  }}>}}};
  const { tools } = await client.listTools();
  for (const tool of tools) {
    for (const raw of [tool.inputSchema, tool.outputSchema]) {
      const schema = raw as unknown as PublishedSchema;
      const variant = schema.properties.scene.anyOf.find(item => item.properties.layout?.const === "stack");
      assert.ok(variant);
      const link = variant.properties.steps.items.properties.links.items;
      assert.deepEqual([link.items.type, link.minItems, link.maxItems], ["string", 2, 3]);
    }
  }

  const original = stackDiagram.parse(JSON.parse(await readFile("examples/kv-cache.json", "utf8")));
  const call = (name: string, extras?: Record<string, unknown>) =>
    client.callTool({name, arguments:{scene:original, ...extras}});
  assert.deepEqual(sceneFrom(await call("render_diagram")), original);
  const edited = await call("update_scene", {node:"pool", label:"Free blocks"});
  assert.equal(sceneFrom(edited).nodes.find(node => node.id === "pool")?.label, "Free blocks");
  const replay = stackDiagram.parse(sceneFrom(await call("simulate_scenario", {first:15,last:16,retries:1})));
  assert.equal(replay.steps.length, original.steps.length + 2);
  assert.deepEqual(replay.steps[16].paint, original.steps[14].paint);
  const invalid = structuredClone(original);
  invalid.steps[0].paint = [{cells:[0,3],state:"unknown"}];
  assert.equal((await call("render_diagram", {scene:invalid})).isError, true);
  invalid.steps[0] = {...original.steps[0],links:[[...original.steps[0].links[0], "waiting"]]};
  assert.equal((await call("render_diagram", {scene:invalid})).isError, true);
});

test("Rate-limit tool calls per batch and keep discovery available", async () => {
  let units = 0;
  const env = {
    MCP_TOOL_LIMIT: {
      async limit({ key, delta }: { key: string; delta: number }) {
        assert.equal(key, "schematics:tool-calls");
        units += delta;
        return { success: units <= 3 };
      }
    }
  };
  const send = (body: unknown) => worker.fetch(new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", accept: "application/json, text/event-stream" },
    body: typeof body === "string" ? body : JSON.stringify(body)
  }), env);
  const rpc = (id: number | string, method: string, params: Record<string, unknown> = {}) => ({ jsonrpc: "2.0", id, method, params });
  const render = (id: number | string) => rpc(id, "tools/call", { name: "render_diagram", arguments: { scene } });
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
  const uri = viewerUri(tools);
  const viewer = await send(rpc(7, "resources/read", { uri }));
  assert.equal((await viewer.json()).result.contents[0].mimeType, "text/html;profile=mcp-app");
  assert.equal((await send(initialize)).status, 200);
  assert.equal((await worker.fetch(new Request("http://localhost/health"), env)).status, 200);
  assert.equal((await send("{")).status, 400);
  assert.equal((await send("a".repeat(131073))).status, 413);
  assert.equal(units, 4);
});
