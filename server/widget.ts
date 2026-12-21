import { App, applyDocumentTheme } from "@modelcontextprotocol/ext-apps";
import { diagram, normalize } from "./scene.js";
import { renderHtml } from "./render-html.js";
import metadata from "../package.json" with { type: "json" };
const { version } = metadata;

declare const OFFLINE_TEMPLATE: string;
const exportTemplate = () => OFFLINE_TEMPLATE.replace(
  "@@APP@@", () => document.getElementById("schematics-renderer")!.textContent ?? ""
);

const app = new App({ name: "Schematics", version }, {});
const main = document.querySelector("main")!;
const notice = document.createElement("div");
notice.setAttribute("role", "status");
notice.style.padding = "12px";
main.hidden = true;
main.before(notice);
notice.textContent = "Loading diagram…";
let unmount: (() => void) | undefined;
const controls = document.createElement("div");
controls.style.cssText = "display:flex;gap:8px";
document.querySelector("footer")!.append(controls);

function addDownload(name: string, mimeType: string, text: string) {
  const button = document.createElement("button");
  button.textContent = "Save " + name.split(".").pop()!.toUpperCase();
  button.onclick = async () => {
    try {
      const response = await app.downloadFile({
        contents: [{ type: "resource", resource: { uri: "file:///" + name, mimeType, text } }]
      });
      if (response.isError) throw new Error();
      notice.hidden = true;
    } catch {
      notice.hidden = false;
      notice.textContent = "Download unavailable. Ask the agent for the scene JSON and offline file.";
    }
  };
  controls.append(button);
}

app.ontoolresult = result => {
  unmount?.();
  unmount = undefined;
  controls.replaceChildren();
  const parsed = diagram.safeParse(result.structuredContent?.scene);
  try {
    if (!parsed.success || result.isError) throw new Error();
    const scene = parsed.data;
    const data = normalize(scene);
    main.hidden = false;
    notice.hidden = true;
    unmount = window.mountSchematicsDiagram(data);
    if (app.getHostCapabilities()?.downloadFile) {
      addDownload("schematics.html", "text/html", renderHtml(exportTemplate(), data));
      addDownload("schematics.json", "application/json", JSON.stringify(scene, null, 2));
    }
  } catch {
    main.hidden = true;
    notice.hidden = false;
    notice.textContent = "The diagram could not be displayed. Check the component IDs and steps.";
  }
};
app.onteardown = async () => {
  unmount?.();
  return {};
};
function applyHostContext() {
  const context = app.getHostContext();
  if (context?.theme) applyDocumentTheme(context.theme);
  const dimensions = context?.containerDimensions;
  const height = dimensions && ("height" in dimensions ? dimensions.height : dimensions.maxHeight);
  if (typeof height === "number" && Number.isFinite(height) && height > 0) {
    main.style.setProperty("--host-height", `${height}px`);
  } else {
    main.style.removeProperty("--host-height");
  }
}
app.addEventListener("hostcontextchanged", applyHostContext);
app.connect()
  .then(applyHostContext)
  .catch(() => {
    notice.textContent = "Open the diagram in an MCP Apps client or use the offline renderer.";
  });
