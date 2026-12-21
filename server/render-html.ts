import type { normalize } from "./scene.js";

export type ViewerScene = ReturnType<typeof normalize>;

export function renderHtml(template: string, scene: ViewerScene) {
  const encoded = JSON.stringify(scene).replaceAll("<", "\\u003c");
  return template.replace("@@SCENE@@", () => encoded);
}
