import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MAX_BATCH_SIZE, readRequestBody, requestBodyTooLargeMessage } from "@modelcontextprotocol/sdk/server/requestBody.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { isJsonContentType } from "@modelcontextprotocol/sdk/shared/mediaType.js";
import { z } from "zod";
import { diagram, edit, normalize, retry, simulate, update, type Diagram } from "./scene.js";
import metadata from "../package.json" with { type: "json" };
const { version } = metadata;

declare const WIDGET_HTML: string;
declare const WIDGET_REVISION: string;
type ToolRateLimit = {
  limit(options: { key: string; delta: number }): Promise<{ success: boolean }>;
};

const maxRequestBodySize = 128 * 1024;
const toolRateWindowSeconds = 60;
const uri = `ui://schematics/viewer-${version}-${WIDGET_REVISION}.html`;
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
    description: "Plan and show a 3D diagram from the question. Choose topology for component handoffs, layered for branches and matrix shapes, or stack for changing state across rows and layers. Send only sanitized component descriptions.",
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

function mcpError(status: number, code: number, message: string, id: string | number | null = null, headers?: HeadersInit) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status, headers });
}

async function checkToolRate(request: Request, limiter: ToolRateLimit) {
  const accept = request.headers.get("accept");
  if (!accept?.includes("application/json") || !accept.includes("text/event-stream")
      || !isJsonContentType(request.headers.get("content-type"))) {
    return undefined;
  }

  let parsedBody: unknown;
  try {
    const body = await readRequestBody(request, maxRequestBodySize);
    if (body.tooLarge) {
      return mcpError(413, -32000, requestBodyTooLargeMessage(maxRequestBodySize));
    }
    parsedBody = JSON.parse(body.text);
  } catch {
    return mcpError(400, -32700, "Parse error: Invalid JSON");
  }

  const messages: unknown[] = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
  if (messages.length > MAX_BATCH_SIZE) return { parsedBody };
  const toolCalls = messages.filter(message => typeof message === "object" && message !== null
    && "method" in message && message.method === "tools/call").length;
  if (toolCalls > 0 && !(await limiter.limit({ key: "schematics:tool-calls", delta: toolCalls })).success) {
    const id = typeof parsedBody === "object" && parsedBody !== null && "id" in parsedBody ? parsedBody.id : null;
    return mcpError(429, -32029, "Schematics is receiving too many tool calls. Try again shortly.",
      typeof id === "string" || typeof id === "number" ? id : null,
      { "Retry-After": String(toolRateWindowSeconds) });
  }
  return { parsedBody };
}

export default {
  async fetch(request: Request, env?: { OPENAI_CHALLENGE?: string; MCP_TOOL_LIMIT?: ToolRateLimit }): Promise<Response> {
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
    const rateCheck = env?.MCP_TOOL_LIMIT && await checkToolRate(request, env.MCP_TOOL_LIMIT);
    if (rateCheck instanceof Response) return rateCheck;
    const server = createServer(url.origin);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request, rateCheck);
    } finally {
      await server.close();
    }
  }
};
