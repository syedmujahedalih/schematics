import { readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { diagram, normalize } from "./scene.ts";
import { renderHtml } from "./render-html.ts";

const usage = "Usage: node render.mjs <scene.json> [diagram.html] [--check | --force]";

async function render(args: string[], loadTemplate: () => string | Promise<string>) {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true,
    options: {
      check: { type: "boolean" },
      force: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const [input, output] = positionals;
  if (!input || positionals.length > 2 || (!values.check && (!output || extname(output).toLowerCase() !== ".html"))) {
    throw new Error(usage);
  }
  const scene = normalize(diagram.parse(JSON.parse(await readFile(input, "utf8"))));
  if (values.check) {
    console.log("Valid scene");
    return;
  }
  const destination = resolve(output);
  const canonicalOutput = await realpath(destination).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return realpath(dirname(destination)).then(parent => resolve(parent, basename(destination)));
  });
  if (await realpath(input) === canonicalOutput) throw new Error("Use a separate output file");
  const template = await loadTemplate();
  await writeFile(destination, renderHtml(template, scene), { flag: values.force ? "w" : "wx" });
  console.log(output);
}

export async function runRenderCli(loadTemplate: () => string | Promise<string>) {
  try {
    await render(process.argv.slice(2), loadTemplate);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
