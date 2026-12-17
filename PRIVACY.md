# Schematics privacy policy

Schematics uses the system description you choose to provide to generate a scene. The scene JSON and the exported HTML can contain the component names, relationships and descriptions supplied in your request. Avoid including credentials, personal data or confidential information in diagram inputs. Review both outputs before sharing them.

The offline renderer reads the scene and creates an HTML file in the execution environment. It makes no network requests.

With the remote viewer enabled, the host sends scene JSON and requested edits to the configured Schematics server. The server processes them in memory to validate, transform and display the diagram. The application code stores no request bodies or account records and logs no scene content. Schematics does not set cookies. Playback and file export run in the viewer.

The reference deployment uses Cloudflare Workers. Cloudflare handles HTTPS traffic and may process network metadata such as IP addresses for service operation and security under [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/). Schematics uses aggregate Worker metrics, such as request counts, errors and execution time, to monitor reliability. The burst limit counts MCP tool calls together at each Cloudflare location using a shared service key. Infrastructure retention depends on the provider and deployment settings. Use the local Node renderer to avoid sending a scene to an MCP server.

The host you use to run Schematics, such as ChatGPT or Codex, processes your request and may store conversation history, attachments or generated files according to its own terms, privacy policy and data controls. You can manage or delete the conversation and attachments using the host's controls. You can delete local copies from your filesystem.

For privacy questions, contact the maintainer without including personal or confidential data. [Schematics issue tracker](https://github.com/syedmujahedalih/schematics/issues)
