import { build as bundle } from "esbuild";
import { zipSync } from "fflate";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { renderHtml } from "../server/render-html.ts";
import { diagram, normalize } from "../server/scene.ts";
import { loadViewerTemplate } from "../server/viewer-template.ts";
import manifestSource from "../plugin.json" with { type: "json" };
import review from "../server/review.json" with { type: "json" };

export const root = fileURLToPath(new URL("../", import.meta.url));
const skill = join(root, "skills/animate-system");
type Files = Record<string, Uint8Array>;
type PackageOptions = { mcpUrl?: string; termsUrl?: string; demoUrl?: string };
const encode = (data: unknown) => Buffer.from(JSON.stringify(data, null, 2));

function publicUrl(value: string) {
  const url = new URL(value);
  if (!/^https:\/\/[^/]/iu.test(value) || url.username || url.password || /[\s?#\\]/u.test(value)) {
    throw new Error("Supply an HTTPS URL without credentials, query or fragment");
  }
  return url;
}

async function readFiles(base: string, paths: string[], prefix = "") {
  const entries = await Promise.all(paths.map(async path => [prefix + path, await readFile(join(base, path))] as const));
  return Object.fromEntries(entries);
}

function archive(path: string, files: Files) {
  const entries = Object.fromEntries(Object.keys(files).sort().map(name => [name, files[name]]));
  return writeFile(path, zipSync(entries, { level: 9, mtime: new Date(1980, 0, 1) }));
}

export async function buildPackages(out: string, { mcpUrl, termsUrl, demoUrl }: PackageOptions = {}) {
  if ((termsUrl || demoUrl) && !mcpUrl) throw new Error("Provide --mcp-url with submission details");
  if (mcpUrl && publicUrl(mcpUrl).pathname !== "/mcp") throw new Error("Use the deployed worker's /mcp endpoint");
  if (termsUrl) publicUrl(termsUrl);
  if (demoUrl) publicUrl(demoUrl);

  const template = await loadViewerTemplate();
  const cli = await bundle({
    stdin: {
      contents: 'import { runRenderCli } from "./server/render-cli.ts"; await runRenderCli(() => OFFLINE_TEMPLATE);',
      resolveDir: root, sourcefile: "render.ts", loader: "ts"
    },
    bundle: true, write: false, platform: "node", format: "esm", target: "node18",
    define: { OFFLINE_TEMPLATE: JSON.stringify(template) }
  });
  const [skillFiles, notices, examples] = await Promise.all([
    readFiles(skill, ["SKILL.md", "agents/openai.yaml", "assets/three-LICENSE.txt", "scripts/zod-LICENSE.txt"], "animate-system/"),
    readFiles(root, ["LICENSE", "NOTICE"]),
    readdir(join(root, "examples"))
  ]);
  skillFiles["animate-system/scripts/render.mjs"] = Buffer.from(cli.outputFiles[0].contents);
  const manifest = structuredClone(manifestSource);
  const openai = manifest.extensions["com.openai"];
  const metadata = openai.interface;
  const portable: Files = {
    ...notices,
    ...Object.fromEntries(Object.entries(skillFiles).map(([path, data]) => ["skills/" + path, data])),
    ...await readFiles(root, [...new Set([metadata.logo, metadata.composerIcon].map(path => path.replace(/^\.\//u, "")))]),
    "plugin.json": encode(manifest)
  };

  await mkdir(out, { recursive: true });
  await Promise.all([
    archive(join(out, "schematics-claude.zip"), { ...skillFiles,
      ...Object.fromEntries(Object.entries(notices).map(([name, data]) => ["animate-system/" + name, data]))
    }),
    archive(join(out, "schematics-chatgpt.zip"), portable),
    ...examples.filter(name => name.endsWith(".json")).map(async name => {
      const data = JSON.parse(await readFile(join(root, "examples", name), "utf8"));
      return writeFile(join(out, basename(name, ".json") + ".html"), renderHtml(template, normalize(diagram.parse(data))));
    })
  ]);

  if (mcpUrl) {
    const connection = {
      $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
      mcpServers: { schematics: {
        type: "streamable-http", url: mcpUrl, extensions: { "com.openai": { auth: { type: "none" } } }
      }}
    };
    const hostedManifest = {
      ...manifest,
      extensions: { ...manifest.extensions, "com.openai": {
        ...openai,
        interface: { ...metadata, ...(termsUrl && { termsOfServiceURL: termsUrl }) },
        review: { test_cases: review, ...(demoUrl && { demo_recording_url: demoUrl }) }
      }}
    };
    await archive(join(out, "schematics-mcp.zip"), {
      ...portable, "mcp.json": encode(connection), "plugin.json": encode(hostedManifest)
    });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { values } = parseArgs({ options: {
      "out-dir": { type: "string", default: join(root, "dist") },
      "mcp-url": { type: "string" },
      "terms-url": { type: "string" },
      "demo-url": { type: "string" }
    }});
    await buildPackages(values["out-dir"], {
      mcpUrl: values["mcp-url"], termsUrl: values["terms-url"], demoUrl: values["demo-url"]
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
