import { build } from "esbuild";
import { copyFile, readFile, mkdir, writeFile } from "node:fs/promises";

const assets = "skills/animate-system/assets/";
const read = name => readFile(assets + name, "utf8");
const [template, library, license, viewer] = await Promise.all(
  ["viewer.html", "three.js", "three-LICENSE.txt", "viewer.js"].map(read)
);
const files = { LIB: library, LICENSE: license, APP: viewer };
const offline = template.replace(/@@(LIB|LICENSE|APP)@@/g, (_, key) => files[key]);
const bridge = await build({
  entryPoints: ["server/widget.ts"], bundle: true, write: false, minify: true,
  platform: "browser", define: { OFFLINE_TEMPLATE: JSON.stringify(offline) }
});
const widget = offline
  .replace("@@SCENE@@", "")
  .replace("</html>", () => "<script>" + bridge.outputFiles[0].text.replace(/<\/script/gi, "<\\/script") + "</script></html>");
await mkdir("dist", { recursive: true });
await writeFile("dist/widget.html", widget);
await build({
  entryPoints: ["server/worker.ts"], outfile: "dist/worker.mjs", bundle: true, format: "esm",
  platform: "node", target: "es2022", minify: true, define: { WIDGET_HTML: JSON.stringify(widget) }
});
// The skill's offline renderer: one file with the scene schema, so it needs only Node 18+.
await build({
  entryPoints: ["server/render.ts"], outfile: "skills/animate-system/scripts/render.mjs", bundle: true,
  format: "esm", platform: "node", target: "node18", minify: true, legalComments: "none",
  banner: { js: "#!/usr/bin/env node\n// Generated from server/render.ts by npm run build. Edit the source, not this file.\n// Bundles Zod, MIT licensed: see zod-LICENSE.txt beside this file." }
});
// The renderer bundles Zod, so its license notice ships beside it.
await copyFile("node_modules/zod/LICENSE", "skills/animate-system/scripts/zod-LICENSE.txt");
