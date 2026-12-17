// Offline renderer for the animate-system skill. npm run build bundles this file, with the
// scene schema, into skills/animate-system/scripts/render.mjs so the skill needs only Node.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { diagram, normalize } from "./scene.js";

const USAGE = "Usage: node render.mjs <scene.json> [output.html] [--check] [--force]";

// Validate a scene and return the normalized data the viewer reads.
export function validate(raw: unknown) {
  const parsed = diagram.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map(issue =>
      (issue.path.length ? issue.path.join(".") + ": " : "") + issue.message);
    throw new Error(issues.join("\n"));
  }
  return normalize(parsed.data);
}

// Embed a scene in the viewer template, the same way the widget's Save HTML does.
export function render(raw: unknown, assets: URL) {
  const read = (name: string) => readFileSync(new URL(name, assets), "utf8");
  const parts: Record<string, string> = {
    LIB: read("three.js"), LICENSE: read("three-LICENSE.txt"), APP: read("viewer.js"),
    SCENE: JSON.stringify(validate(raw)).replaceAll("<", "\\u003c")
  };
  return read("viewer.html").replace(/@@([A-Z]+)@@/g, (_, key: string) => parts[key]);
}

function main(argv: string[]) {
  const flags = argv.filter(arg => arg.startsWith("--"));
  const [scene, output, ...extra] = argv.filter(arg => !arg.startsWith("--"));
  const unknown = flags.filter(flag => !["--check", "--force"].includes(flag));
  if (flags.includes("--help")) return console.log(USAGE);
  if (unknown.length || extra.length || !scene) throw new Error(USAGE);
  const raw = JSON.parse(readFileSync(scene, "utf8"));
  if (flags.includes("--check")) {
    validate(raw);
    return console.log("Valid scene");
  }
  if (!output || !output.toLowerCase().endsWith(".html")) throw new Error("Choose a .html output or pass --check");
  if (existsSync(output) && realpathSync(output) === realpathSync(scene)) throw new Error("Use a separate output file");
  const html = render(raw, new URL("../assets/", import.meta.url));
  writeFileSync(output, html, { encoding: "utf8", flag: flags.includes("--force") ? "w" : "wx" });
  console.log(output);
}

// Compare real paths, so a symlinked skill directory or temporary directory still runs.
const invoked = (path: string | undefined) => {
  try {
    return !!path && realpathSync(resolve(path)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (invoked(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    const message = (error as NodeJS.ErrnoException).code === "EEXIST"
      ? "The output exists. Choose a new name or pass --force"
      : (error as Error).message;
    console.error("render.mjs: error: " + message);
    process.exit(2);
  }
}
