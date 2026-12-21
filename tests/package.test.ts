import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { unzipSync, strFromU8 } from "fflate";
import { buildPackages, root } from "../scripts/build.ts";
import { diagram, normalize, stackDiagram } from "../server/scene.ts";
import { renderHtml } from "../server/render-html.ts";
import { loadViewerTemplate } from "../server/viewer-template.ts";

const run = promisify(execFile);
const readJson = async (path: string) => JSON.parse(await readFile(join(root, path), "utf8"));
const sample = () => readJson("examples/agents.json").then(data => diagram.parse(data));

test("Normalize parallel and retried links, and reject invalid links and IDs", async () => {
  const scene = await sample();
  const frames = normalize(scene).steps;
  assert.equal(frames[3].active.length, 2);
  assert.deepEqual(frames[3].active, frames[7].active);
  for (const links of [[["issue", "unknown"]], [["issue", "issue"]], [], [["lead", "issue"], ["lead", "issue"]]]) {
    const invalid = structuredClone(scene);
    invalid.steps[0].links = links;
    assert.throws(() => normalize(diagram.parse(invalid)));
  }
  scene.nodes[0].id = "worker";
  assert.throws(() => normalize(scene), /distinct component IDs/);
});

test("Scene text is escaped and replacement markers remain literal", async () => {
  const scene = await sample();
  scene.title = "</script><script>alert(1)</script>@@APP@@";
  const html = renderHtml(await loadViewerTemplate(), normalize(scene));
  assert.doesNotMatch(html, /<script>alert/);
  assert.ok(html.includes(String.raw`\u003c/script>`));
  assert.ok(html.includes("@@APP@@"));
});

test("Keep stack validation for paint, layers, slots and blocked links", async () => {
  const kvCache = stackDiagram.parse(await readJson("examples/kv-cache.json"));
  const view = normalize(kvCache);
  assert.ok("layout" in view);
  assert.deepEqual(view.stack.lanes, ["K", "V"]);
  assert.equal(view.stack.group, 4);
  assert.ok(view.steps.some(step => step.blocked.length > 0));

  const scene = stackDiagram.parse(await readJson("examples/network.json"));
  const invalid: Array<(value: typeof scene) => void> = [
    value => { value.steps[0].paint![0].state = "unknown"; },
    value => { value.steps[0].paint![0].base = [0, 1]; },
    value => { value.steps[0].paint![0].cells = [0, value.stack.columns]; },
    value => { value.steps[0].paint![0].layers = [1, value.stack.layers.length + 1]; },
    value => { value.nodes[0].layer = 1; },
    value => { value.nodes[5].place = "stack"; },
    value => { value.nodes[1].layer = 3; },
    value => { value.nodes.push(...[0, 1].map(i => ({id:"x" + i,label:"X",detail:"X",place:"front" as const}))); },
    value => { delete value.stack.transcript; },
    value => { value.steps[0].rows = {app:[["a"]]}; },
    value => { value.steps[0].links[0].push("stuck"); },
    value => { delete value.stack.slots; },
    value => { value.stack.states.push({id:"clear",label:"Clear",color:"blue"}); },
    value => { value.steps[0].exit = value.stack.columns; },
    value => { value.stack.groupLabel = "page"; }
  ];
  for (const [index, change] of invalid.entries()) {
    const input = structuredClone(scene);
    change(input);
    assert.throws(() => normalize(diagram.parse(input)), `stack validation case ${index + 1}`);
  }
  assert.throws(() => diagram.parse({...scene,layout:"grid"}));
});

test("Plugin manifests agree on identity", async () => {
  const [main, claude] = await Promise.all([readJson("plugin.json"), readJson(".claude-plugin/plugin.json")]);
  for (const key of ["name", "version", "description", "license"]) assert.equal(main[key], claude[key]);
});

test("Package each distribution and render in an isolated Node-only checkout", async t => {
  const out = await mkdtemp(join(tmpdir(), "schematics-package-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const mcpUrl = "https://schematics.example.com/mcp";
  await assert.rejects(buildPackages(out, { mcpUrl: mcpUrl + "?secret=key" }), /without credentials/);
  await buildPackages(out, { mcpUrl, termsUrl: "https://example.com/terms", demoUrl: "https://example.com/demo" });

  const hosted = unzipSync(await readFile(join(out, "schematics-mcp.zip")));
  const connection = JSON.parse(strFromU8(hosted["mcp.json"])).mcpServers.schematics;
  const manifest = JSON.parse(strFromU8(hosted["plugin.json"]));
  const community = manifest.extensions["com.openai"];
  assert.equal(connection.url, mcpUrl);
  assert.equal(connection.type, "streamable-http");
  assert.equal(manifest.license, "MIT");
  assert.equal(community.review.test_cases.positive.length, 5);
  assert.equal(community.review.test_cases.negative.length, 3);
  assert.equal(community.interface.termsOfServiceURL, "https://example.com/terms");
  assert.equal(community.review.demo_recording_url, "https://example.com/demo");

  for (const [client, prefix] of [["chatgpt", "skills/"], ["claude", ""]]) {
    const destination = join(out, client);
    const entries = unzipSync(await readFile(join(out, `schematics-${client}.zip`)));
    assert.ok(entries[prefix + "animate-system/SKILL.md"]);
    assert.ok(entries[prefix + "animate-system/assets/three-LICENSE.txt"]);
    assert.ok(entries[prefix + "animate-system/scripts/zod-LICENSE.txt"]);
    assert.ok(!entries["mcp.json"]);
    for (const name of ["LICENSE", "NOTICE"]) {
      assert.deepEqual(Buffer.from(entries[(client === "claude" ? "animate-system/" : "") + name]),
        await readFile(join(root, name)));
    }
    if (client === "chatgpt") {
      const plugin = JSON.parse(strFromU8(entries["plugin.json"])).extensions["com.openai"].interface;
      assert.ok(plugin.shortDescription.length <= 30);
      for (const field of ["logo", "composerIcon"]) assert.ok(entries[plugin[field].replace(/^\.\//u, "")]);
    }
    await mkdir(destination);
    const cli = join(destination, "render.mjs");
    await writeFile(cli, entries[prefix + "animate-system/scripts/render.mjs"]);
    for (const scene of (await readdir(join(root, "examples"))).filter(name => name.endsWith(".json"))) {
      const output = scene.replace(/\.json$/u, ".html");
      const scenePath = join(root, "examples", scene);
      await run(process.execPath, [cli, scenePath, output], { cwd: destination });
      assert.deepEqual(await readFile(join(destination, output)), await readFile(join(out, output)));
      await assert.rejects(run(process.execPath, [cli, scenePath, output], { cwd: destination }), /EEXIST/);
      await run(process.execPath, [cli, scenePath, output, "--force"], { cwd: destination });
      assert.match((await run(process.execPath, [cli, scenePath, "--check"], { cwd: destination })).stdout, /Valid scene/);
    }
  }
});
