import { App, applyDocumentTheme } from "@modelcontextprotocol/ext-apps";
import { diagram, normalize } from "./scene.js";
import metadata from "../package.json" with { type: "json" };
const { version } = metadata;

declare const OFFLINE_TEMPLATE: string;
declare function mountDiagram(data: ReturnType<typeof normalize>): () => void;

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
    unmount = mountDiagram(data);
    if (app.getHostCapabilities()?.downloadFile) {
      const encoded = JSON.stringify(data).replaceAll("<", "\\u003c");
      addDownload("schematics.html", "text/html", OFFLINE_TEMPLATE.replace("@@SCENE@@", () => encoded));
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
function applyHostTheme(context: ReturnType<App["getHostContext"]>) {
  if (context?.theme) applyDocumentTheme(context.theme);
}
app.addEventListener("hostcontextchanged", applyHostTheme);
app.connect()
  .then(() => applyHostTheme(app.getHostContext()))
  .catch(() => {
    notice.textContent = "Open the diagram in an MCP Apps client or use the offline renderer.";
  });
