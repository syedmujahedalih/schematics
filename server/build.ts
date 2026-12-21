import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { loadViewerBundle } from "./viewer-template.ts";

const { template, renderer } = await loadViewerBundle();
const bridge = await build({
  entryPoints: ["server/widget.ts"], bundle: true, write: false, minify: true,
  platform: "browser", define: { OFFLINE_TEMPLATE: JSON.stringify(template) }
});
const widget = template
  .replace("@@SCENE@@", "")
  .replace("@@APP@@", () => renderer)
  .replace("</html>", () => "<script>" + bridge.outputFiles[0].text.replace(/<\/script/gi, "<\\/script") + "</script></html>");
const revision = createHash("sha256").update(widget).digest("hex").slice(0, 16);
await mkdir("dist", { recursive: true });
await writeFile("dist/widget.html", widget);
await build({
  entryPoints: ["server/worker.ts"], outfile: "dist/worker.mjs", bundle: true, format: "esm",
  platform: "node", target: "es2022", minify: true,
  define: { WIDGET_HTML: JSON.stringify(widget), WIDGET_REVISION: JSON.stringify(revision) }
});
