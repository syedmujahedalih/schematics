import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { diagram, edit, normalize, retry, simulate, update, type Diagram } from "./scene.js";
import metadata from "../package.json" with { type: "json" };
const { version } = metadata;

declare const WIDGET_HTML: string;
const uri = "ui://schematics/viewer-" + version + ".html";
const mimeType = "text/html;profile=mcp-app";
const outputSchema = z.object({ scene: diagram });
const common = {
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  outputSchema
};

function result(scene: Diagram) {
  normalize(scene);
  return {
    structuredContent: { scene },
    content: [{
      type: "text" as const,
      text: [scene.title, ...scene.steps.map((step, index) => `${index + 1}. ${step.text}`)].join("\n")
    }]
  };
}

function createServer(domain: string) {
  const server = new McpServer({ name: "schematics", version });
  server.registerResource("Schematics viewer", uri, { mimeType }, async () => ({
    contents: [{
      uri, mimeType, text: WIDGET_HTML,
      _meta: { ui: { domain, csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } }
    }]
  }));
  const securitySchemes = [{ type: "noauth" }];
  server.registerTool("render_diagram", {
    ...common,
    title: "Render a system diagram",
    description: "Show a complete diagram with animated steps. Use for a new scene or the final result of an edit. Send only sanitized component descriptions.",
    inputSchema: z.strictObject({ scene: diagram }),
    _meta: { securitySchemes, ui: { resourceUri: uri } }
  }, ({ scene }) => result(scene));

  server.registerTool("update_scene", {
    ...common,
    title: "Edit a component",
    description: "Return a copy of a supplied scene with a component label or detail changed. Render the returned scene to show it.",
    inputSchema: edit,
    _meta: { securitySchemes }
  }, input => result(update(input)));

  server.registerTool("simulate_scenario", {
    ...common,
    title: "Replay retries",
    description: "Illustrate retries by repeating a selected sequence of steps before continuing. Returns a scene for render_diagram. No timing or throughput estimates.",
    inputSchema: retry,
    _meta: { securitySchemes }
  }, input => result(simulate(input)));
  return server;
}

export default {
  async fetch(request: Request, env?: { OPENAI_CHALLENGE?: string }): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/.well-known/openai-apps-challenge" && env?.OPENAI_CHALLENGE) {
      return new Response(env.OPENAI_CHALLENGE, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/" && request.method === "GET") {
      return Response.redirect("https://github.com/syedmujahedalih/schematics", 302);
    }
    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({ name: "schematics", version });
    }
    if (url.pathname !== "/mcp") return new Response("Unknown path", { status: 404 });
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin && origin !== "https://chatgpt.com") {
      return new Response("Unrecognized origin", { status: 403 });
    }
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    }
    const server = createServer(url.origin);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 131072
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  }
};
