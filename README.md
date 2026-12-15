# Schematics

Schematics turns a system description into an interactive 3D diagram. Follow a request through the components, step through a trace and replay failures. Use the embedded viewer in an MCP Apps host or export a standalone HTML file with the included Python renderer.

Try asking your agent to **show what prefill puts in the KV cache and where the first generated token comes from**. Or ask it to animate a coding agent sending the same patch to a reviewer and test runner, then retrying only after a failed test.

## Run the MCP server

Use Node.js 22.16 or newer, npm and Python 3.9+. Run these commands from the repository root.

```sh
npm ci
npm test
npm run dev
```

Connect an MCP Apps client to `http://127.0.0.1:8787/mcp` using Streamable HTTP. The server accepts POST requests without authentication. For Claude Code, run `claude mcp add --transport http schematics http://127.0.0.1:8787/mcp`. For Codex, run `codex mcp add schematics --url http://127.0.0.1:8787/mcp`. The skill can also run on its own.

| Tool | Behavior |
| --- | --- |
| `render_diagram` | Validates a complete scene, returns its JSON and a text trace, and opens the viewer in compatible hosts. |
| `update_scene` | Returns a copy with one component's label or details updated. |
| `simulate_scenario` | Repeats a range of steps to illustrate retries. The input uses inclusive, one-based positions. |

Pass the resulting scene to `render_diagram` after edits. The server stores no conversation state. Playback and camera controls run in the viewer. Save HTML and JSON appear when the host advertises file downloads. The Python script below can also export the same scene.

## Install the skill

Run `python3 scripts/build.py` to create the two offline installers and example diagrams. The renderer needs only Python 3.9+. If your chat client cannot execute the script, ask for the scene JSON and render it locally.

| Client | How to load Schematics |
| --- | --- |
| [ChatGPT web](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) | Build the package below. In Plugins, use Add ZIP file where available and choose `dist/schematics-chatgpt.zip`. Workspace policies may limit uploads. |
| [Claude](https://support.claude.com/en/articles/12512198-how-to-create-custom-skills) | Build the package below. Enable code execution and upload `dist/schematics-claude.zip` as a custom skill. |
| [Kiro](https://kiro.dev/docs/powers/installation/) | In Powers, choose Add Custom Power and import this repository's local folder or accessible GitHub URL. |
| [Claude Code](https://code.claude.com/docs/en/plugins) | Run `claude --plugin-dir /absolute/path/to/schematics` and invoke `/schematics:animate-system`. |
| [Codex](https://developers.openai.com/plugins/build/plugins) | Run the two commands below from the repository root. Start a new session and ask for Schematics. |

```sh
codex plugin marketplace add "$PWD"
codex plugin add schematics@schematics-tools
```

For a persistent Claude Code installation, run `/plugin marketplace add syedmujahedalih/schematics` and then `/plugin install schematics@schematics-tools`.

## Run without an agent

```sh
python3 scripts/build.py
```

Open `dist/agents.html` or `dist/prefill.html`. Drag or focus the diagram and use the arrow keys to rotate. Press Home to reset the camera. Select a chip to inspect it. Use the timeline to revisit any handoff. Playback starts paused when reduced motion is enabled.

## Design a trace

Copy [the coding example](examples/agents.json) or [the inference example](examples/prefill.json). Give the central component the first slot. The others run clockwise from the left. A step contains a sentence and directed links. Group parallel operations together, use separate steps for sequential work and repeat an earlier link for a retry. See the [authoring instructions](skills/animate-system/SKILL.md) for limits and icons.

```sh
python3 skills/animate-system/scripts/render.py examples/agents.json --check
python3 skills/animate-system/scripts/render.py examples/agents.json my-trace.html
python3 -m unittest discover -s tests
```

The renderer refuses to overwrite files unless you pass `--force`. The HTML embeds all scene data, including component details. Review it before sharing. These examples are illustrative, with no live telemetry or benchmark measurements. The renderer handles 2–9 components and up to 40 steps. It draws directed workflows, not quantitative charts.

## Deploy and package the combined plugin

Run `npm run deploy` from a checkout with Cloudflare access. Set `SCHEMATICS_URL` to the deployed HTTPS origin without a trailing slash. Test the worker and generate a separate remote package.

```sh
curl --fail "$SCHEMATICS_URL/health"
TEST_MCP_URL="$SCHEMATICS_URL/mcp" node --test tests/mcp.test.mjs
python3 scripts/build.py --mcp-url "$SCHEMATICS_URL/mcp"
```

Use **dist/schematics-mcp.zip** for the combined plugin. It includes the skill, the generated root `mcp.json`, a viewer connection and draft review cases. The server runs on Cloudflare. The two offline archives omit the remote connection. Keep generated archives in the ignored dist directory.

Before uploading, review [the data policy](PRIVACY.md) against the deployed configuration, publish your terms and record a walkthrough. Provide their URLs at packaging time.

```sh
python3 scripts/build.py --mcp-url "$SCHEMATICS_URL/mcp" --terms-url "$TERMS_URL" --demo-url "$DEMO_URL"
```

Upload the combined ZIP as the initial draft in the [OpenAI developer portal](https://platform.openai.com/plugins). To verify the endpoint, run `npx wrangler secret put OPENAI_CHALLENGE` and enter the challenge value supplied by OpenAI. The worker serves the exact value at `/.well-known/openai-apps-challenge`. Check the tool annotations and run the [review prompts](server/review.json) in the host before submitting. The tools only transform the supplied JSON in memory. They have no external data sources, state changes or destructive effects. See the [submission guide](https://developers.openai.com/plugins/deploy/submission).

## Renderer

The scene uses a Three.js r180 orthographic camera, scene graph and matrix transforms with Canvas 2D drawing. The bundled Three.js subset retains its [MIT license](skills/animate-system/assets/three-LICENSE.txt). To regenerate it, export Vector3, Matrix4, Scene, Group and OrthographicCamera from three@0.180.0/build/three.core.min.js in a local entry module and bundle using esbuild 0.25.12 with `--bundle --minify --format=iife --global-name=THREE`. No project-wide open-source license has been selected.

For optional browser tests, install the Python Playwright package and Chromium, build the examples, then run `python3 tests/browser_check.py` and `python3 tests/widget_check.py` after `npm run build`. Set `CHROMIUM_PATH` to use an existing Chromium executable.
