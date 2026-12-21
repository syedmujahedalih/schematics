# Schematics

**Interactive isometric systems visualization for ChatGPT and Codex.**

Schematics turns a system description into an animated technical diagram. Rotate the view, select a component to see its role, or step through the timeline to follow how a request moves. Highlight parallel handoffs and replay retries from the same scene.

![Schematics highlights the Prefill and KV cache components while the timeline explains how prefill writes attention keys and values.](assets/previews/prefill-viewer.jpg)

*The bundled inference example, paused on the KV cache write.*

Layered diagrams show stages, branches, and merges in 3D. Matrix annotations become sampled grids shaped by their row and column counts. Use the view switcher to change perspective while keeping the current step. See the [LoRA example](examples/lora.json).

## What to visualize

- **LLM inference.** Trace a request through disaggregated prefill and decode, including the KV cache handoff and continuous batching.
- **Agent orchestration.** Show a coding agent sending a patch to a reviewer and a test runner in parallel, then retrying a failed test.
- **Distributed systems.** Follow a request through an API, cache and data store, or show how services respond to a timeout.
- **Layered internals.** Watch a model's KV cache fill layer by layer, or segments move down a network stack and get resent after a loss. Any stack of layers over a row of items works the same way.

## Availability

The Cloudflare-hosted viewer has been tested in ChatGPT through a personal MCP plugin. The first planned directory release is **v0.2.0**, with the skill and hosted MCP server in one plugin. Once published, Schematics will be discoverable in the shared Plugins directory for ChatGPT and Codex. [OpenAI plugin guide](https://developers.openai.com/plugins/quickstart)

<details>
<summary>See the embedded viewer in ChatGPT</summary>

![Schematics in ChatGPT showing a client, API and cache at the second step of the test trace.](assets/previews/chatgpt-viewer.jpg)

</details>

## How it works

The agent skill guides the host in turning a description into a JSON scene with components, directed links and narrated steps. The hosted MCP server validates that scene, applies label and detail edits or expands retries, and supplies the embedded viewer. The viewer uses an orthographic Three.js camera and HTML Canvas to draw the scene and animate each handoff.

Supported hosts can save the diagram as editable JSON or standalone HTML that opens offline. The Worker processes scene data in memory. See the [privacy policy](PRIVACY.md) for details about remote processing and exports.

## Contributing

See the [contributor guide](CONTRIBUTING.md) for local development, test examples, Cloudflare deployment and directory release packaging.

## License

The original Schematics code, skill, and documentation use the [MIT License](LICENSE). The Schematics logo and reviewer walkthrough are reserved. Third-party code retains the licenses described in the [license notice](NOTICE).
