import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const assets = new URL("../skills/animate-system/assets/", import.meta.url);
const read = (name: string) => readFile(new URL(name, assets), "utf8");

export async function loadViewerBundle() {
  const [template, license, viewer] = await Promise.all([
    read("viewer.html"), read("three-LICENSE.txt"),
    build({
      entryPoints: [fileURLToPath(new URL("viewer.ts", assets))],
      bundle: true, write: false, minify: true, platform: "browser", format: "iife"
    })
  ]);
  const source = viewer.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  return { template, renderer: `/* ${license} */\n${source}` };
}

export async function loadViewerTemplate() {
  const { template, renderer } = await loadViewerBundle();
  return template.replace("@@APP@@", () => renderer);
}
