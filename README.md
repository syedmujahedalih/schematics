# Schematics

Trace a request through a system. Schematics turns a description into an interactive isometric diagram with a narrated timeline, component details and animated handoffs. The agent writes an editable JSON scene. A bundled Python script produces one HTML file that opens offline in a browser.

Try asking your agent to **show what prefill puts in the KV cache and where the first generated token comes from**. Or ask it to animate a coding agent sending the same patch to a reviewer and test runner, then retrying only after a failed test.

## Install

Choose one route. Use Python 3.9 or newer in the agent's execution environment. No API key, hosted MCP server, build tool or third-party Python packages are needed. If your chat client cannot execute the script, ask for the scene JSON and render it locally.

| Client | How to load Schematics |
| --- | --- |
| [ChatGPT web](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) | In Plugins, use Add ZIP file or Upload plugin where available. Choose the [ChatGPT package](packages/schematics-chatgpt.zip). Workspace policies may limit uploads. |
| [Claude](https://support.claude.com/en/articles/12512198-how-to-create-custom-skills) | Enable code execution and upload the [Claude package](packages/schematics-claude.zip) as a custom skill. |
| [Kiro](https://kiro.dev/docs/powers/installation/) | In Powers, choose Add Custom Power and import this repository's local folder or accessible GitHub URL. |
| [Claude Code](https://code.claude.com/docs/en/plugins) | Run `claude --plugin-dir /absolute/path/to/schematics` and invoke `/schematics:animate-system`. |
| [Codex](https://developers.openai.com/plugins/build/plugins) | Run the two commands below from the repository root. Start a new session and ask for Schematics. |

```sh
codex plugin marketplace add "$PWD"
codex plugin add schematics@schematics-tools
```

For a persistent Claude Code installation, run `/plugin marketplace add /absolute/path/to/schematics` and then `/plugin install schematics@schematics-tools`. After publication, the GitHub shorthand for the marketplace is `syedmujahedalih/schematics`.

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

## Packaging

The [portable manifest](plugin.json) and Claude Code compatibility manifest share one skill. Build the two ZIPs with `python3 scripts/build.py` and copy the resulting ZIPs from dist into packages when releasing. The ChatGPT archive includes the root manifest. Claude's archive has a single top-level skill folder. Both embed the same renderer. The full GitHub source ZIP is for developers.

The scene uses a Three.js r180 orthographic camera, scene graph and matrix transforms with Canvas 2D drawing. The bundled Three.js subset retains its [MIT license](skills/animate-system/assets/three-LICENSE.txt). To regenerate it, export Vector3, Matrix4, Scene, Group and OrthographicCamera from three@0.180.0/build/three.core.min.js in a local entry module and bundle using esbuild 0.25.12 with `--bundle --minify --format=iife --global-name=THREE`. No project-wide open-source license has been selected.

For optional browser tests, install the Python Playwright package and Chromium, build the examples, then run `python3 tests/browser_check.py`. Set `CHROMIUM_PATH` to use an existing Chromium executable.
