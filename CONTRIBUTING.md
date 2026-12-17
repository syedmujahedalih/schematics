# Contributing to Schematics

This guide covers local development, host testing and release packaging for [Schematics](README.md).

## Run the MCP server locally

Use Node.js 22.16 or newer, npm and Python 3.9+. Run these commands from the repository root.

```sh
npm ci
npm test
npm run dev
```

Connect an MCP Apps client to `http://127.0.0.1:8787/mcp` using Streamable HTTP. For Claude Code, run `claude mcp add --transport http schematics http://127.0.0.1:8787/mcp`. For Codex, run `codex mcp add schematics --url http://127.0.0.1:8787/mcp`.

## Test the viewer in ChatGPT

Use an HTTPS deployment of your Worker with a URL ending in `/mcp`, or connect a local instance for private testing through a [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).

1. Open the [Plugins page](https://chatgpt.com/plugins) and select **Add → Add custom MCP server**.
2. Name it **Schematics**. Enter your Worker URL or select **Tunnel**. Select **No authentication** for the Schematics server as configured in this repository.
3. Review the connection warning, then select **Create as a plugin** and **Connect Schematics**.
4. Select **Try in chat** and ask Schematics to draw a client calling an API, followed by the API reading a cache. Use **Next step** in the viewer to follow the request.

The Worker accepts requests without authentication. Use sample scenes when testing over public HTTPS. See the [privacy policy](PRIVACY.md) for how remote and offline rendering handle scene data.

## MCP tools

| Tool | Behavior |
| --- | --- |
| `render_diagram` | Validates a complete scene, returns its JSON and a text trace, and opens the viewer in compatible hosts. |
| `update_scene` | Returns a copy with one component's label or details updated. |
| `simulate_scenario` | Returns a scene with a selected range of steps repeated to illustrate retries. It uses inclusive, one-based positions. |

Pass the resulting scene to `render_diagram` after edits or retries. The Worker processes supplied scene JSON in memory and stores no conversation state. Playback and camera controls run in the viewer. **Save HTML** and **Save JSON** appear when the host supports file downloads.

## Test the skill locally

Run `npm run build`, then `python3 scripts/build.py`, to create the two offline installers and example diagrams. The skill's renderer needs only Node 18 or newer. If your chat client cannot execute the script, ask for the scene JSON and render it locally.

| Client | How to load Schematics |
| --- | --- |
| [ChatGPT web](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) | In Plugins, select **Add → Upload plugin archive** where available and choose `dist/schematics-chatgpt.zip`. Workspace policies may limit uploads. |
| [Claude](https://support.claude.com/en/articles/12512198-how-to-create-custom-skills) | Enable code execution and upload `dist/schematics-claude.zip` as a custom skill. |
| [Kiro](https://kiro.dev/docs/powers/installation/) | In Powers, choose Add Custom Power and import this repository's local folder or accessible GitHub URL. |
| [Claude Code](https://code.claude.com/docs/en/plugins) | Run `claude --plugin-dir /absolute/path/to/schematics` and invoke `/schematics:animate-system`. |
| [Codex](https://developers.openai.com/plugins/build/plugins) | Run the two commands below from the repository root. Start a new session and ask for Schematics. |

```sh
codex plugin marketplace add "$PWD"
codex plugin add schematics@schematics-tools
```

For a persistent Claude Code installation, run `/plugin marketplace add syedmujahedalih/schematics` and then `/plugin install schematics@schematics-tools`.

## Build the offline examples

```sh
python3 scripts/build.py
```

Open `dist/agents.html`, `dist/prefill.html`, `dist/kv-cache.html` or `dist/network.html`. Drag or focus the diagram and use the arrow keys to rotate. Press Home to reset the camera. Select a chip to inspect it. Use the timeline to revisit any handoff. Playback starts paused when reduced motion is enabled.

## Design a trace

Copy [the coding example](examples/agents.json) or [the inference example](examples/prefill.json). Give the central component the first slot. The others run clockwise from the left. A step contains a sentence and directed links. Group parallel operations together, use separate steps for sequential work and repeat an earlier link for a retry. See the [authoring instructions](skills/animate-system/SKILL.md) for limits and icons.

For work that happens inside a stack of layers, such as a model's KV cache or a network stack, set `"layout": "stack"`. Copy [the KV cache example](examples/kv-cache.json) or [the TCP example](examples/network.json). Each layer is a storey with one cell per column, and steps recolour cells to show what was read, written, lost or freed. The server and the offline renderer share one schema in `server/scene.ts`.

```sh
node skills/animate-system/scripts/render.mjs examples/agents.json --check
node skills/animate-system/scripts/render.mjs examples/agents.json my-trace.html
npm test
```

`npm run build` generates `render.mjs` from `server/render.ts` and the schema, and copies Zod's license notice beside it as `zod-LICENSE.txt`, because the renderer bundles Zod. Commit both after changing the renderer, the schema or the Zod version. The renderer refuses to overwrite files unless you pass `--force`. The HTML embeds all scene data, including component details. Review it before sharing. These examples are illustrative, with no live telemetry or benchmark measurements. The renderer handles 2–9 components, or 2–12 in a layered scene, and up to 40 steps. It draws directed workflows, not quantitative charts.

## Deploy to Cloudflare

Install dependencies with `npm ci` and run `npm test` before deploying. Run `npm run deploy` from a checkout with Cloudflare access, then set `SCHEMATICS_URL` to the Worker’s HTTPS origin without a trailing slash.

```sh
curl --fail "$SCHEMATICS_URL/health"
TEST_MCP_URL="$SCHEMATICS_URL/mcp" node --test tests/mcp.test.mjs
```

The HTTPS test initializes the server, reads the viewer resource and calls all three tools, including the retry case for a full-length step. Open a sample diagram in ChatGPT after making viewer changes and advance the timeline to check the embedded UI.

## Prepare a directory release

Build the plugin archive with the stable public HTTPS MCP URL for the release. The combined archive includes the skill, `mcp.json` with the hosted server connection, and the draft review cases. Keep generated archives in the ignored `dist` directory.

Before submitting, review [the privacy policy](PRIVACY.md) against the deployed configuration, publish the terms of service and record a walkthrough. Supply both URLs when building the release ZIP.

```sh
python3 scripts/build.py --mcp-url "$SCHEMATICS_URL/mcp" --terms-url "$TERMS_URL" --demo-url "$DEMO_URL"
```

Upload `dist/schematics-mcp.zip` as the initial draft in the [OpenAI developer portal](https://platform.openai.com/plugins). To verify the Worker hostname, run `npx wrangler secret put OPENAI_CHALLENGE` and enter the challenge value from the portal. The Worker serves it as plain text at `/.well-known/openai-apps-challenge`.

Check the scanned tools and run the [five positive and three negative review cases](server/review.json) in ChatGPT. Resolve required findings, submit the draft for review, and publish it after approval. See the [OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission).

## Renderer

The scene uses a Three.js r180 orthographic camera, scene graph and matrix transforms with Canvas 2D drawing. The bundled Three.js subset retains its [MIT license](skills/animate-system/assets/three-LICENSE.txt). To regenerate it, export Vector3, Matrix4, Scene, Group and OrthographicCamera from three@0.180.0/build/three.core.min.js in a local entry module and bundle using esbuild 0.25.12 with `--bundle --minify --format=iife --global-name=THREE`.

For optional browser tests, install the Python Playwright package and Chromium, build the examples, then run `python3 tests/browser_check.py` and `python3 tests/widget_check.py` after `npm run build`. Set `CHROMIUM_PATH` to use an existing Chromium executable.

Without a browser, `node tests/canvas_check.mjs` runs the viewer in Node with a Skia canvas after `npm install --no-save @napi-rs/canvas`. It visits every step of every example at desktop and phone sizes in both themes, plays each example through, and fails on errors or hidden labels. Pass a directory to save PNGs. Its labels use estimated text widths, so confirm layout changes in a browser as well.
