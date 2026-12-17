"""Build offline packages and, given an endpoint, a separate MCP package."""
import argparse
import json
from pathlib import Path
import subprocess
from urllib.parse import urlsplit
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "skills/animate-system"
RENDER = SKILL / "scripts/render.mjs"


def public_url(value):
    parts = urlsplit(value)
    if (parts.scheme != "https" or not parts.hostname or parts.username is not None
            or parts.query or parts.fragment or any(c.isspace() for c in value)):
        raise ValueError("Supply an HTTPS URL without credentials, query or fragment")
    return value


def write_zip(path, entries):
    with ZipFile(path, "w") as archive:
        for name, content in sorted(entries.items()):
            archive.writestr(ZipInfo(name), content, ZIP_DEFLATED)


def build(out, mcp_url=None, terms_url=None, demo_url=None):
    if (terms_url or demo_url) and not mcp_url:
        raise ValueError("Provide --mcp-url with submission details")
    out.mkdir(exist_ok=True, parents=True)
    manifest = json.loads((ROOT / "plugin.json").read_text(encoding="utf-8"))
    settings = manifest["extensions"]["com.openai"]
    interface = settings["interface"]
    files = ["SKILL.md", "scripts/render.mjs", "agents/openai.yaml", "assets/viewer.html",
             "assets/viewer.js", "assets/three.js", "assets/three-LICENSE.txt",
             "scripts/zod-LICENSE.txt"]
    skill = {"animate-system/" + name: (SKILL / name).read_bytes() for name in files}
    notices = {name: (ROOT / name).read_bytes() for name in ("LICENSE", "NOTICE")}
    claude_notices = {"animate-system/" + name: content for name, content in notices.items()}
    write_zip(out / "schematics-claude.zip", skill | claude_notices)
    portable = {"skills/" + name: content for name, content in skill.items()}
    portable.update(notices)
    for key in ("logo", "composerIcon"):
        path = ROOT / interface[key]
        portable[path.relative_to(ROOT).as_posix()] = path.read_bytes()
    portable["plugin.json"] = json.dumps(manifest, indent=2)
    write_zip(out / "schematics-chatgpt.zip", portable)
    if mcp_url:
        if urlsplit(public_url(mcp_url)).path != "/mcp":
            raise ValueError("Use the deployed worker's /mcp endpoint")
        connection = {
            "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
            "mcpServers": {"schematics": {
                "type": "streamable-http", "url": mcp_url,
                "extensions": {"com.openai": {"auth": {"type": "none"}}}
            }}
        }
        settings["review"] = {
            "test_cases": json.loads((ROOT / "server/review.json").read_text(encoding="utf-8"))
        }
        if terms_url:
            interface["termsOfServiceURL"] = public_url(terms_url)
        if demo_url:
            settings["review"]["demo_recording_url"] = public_url(demo_url)
        portable["mcp.json"] = json.dumps(connection, indent=2)
        portable["plugin.json"] = json.dumps(manifest, indent=2)
        write_zip(out / "schematics-mcp.zip", portable)
    for source in sorted((ROOT / "examples").glob("*.json")):
        result = subprocess.run(["node", RENDER, source, out / source.with_suffix(".html").name, "--force"],
                                capture_output=True, text=True)
        if result.returncode:
            raise ValueError(f"{source.name}: {result.stderr.strip()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mcp-url")
    parser.add_argument("--terms-url")
    parser.add_argument("--demo-url")
    args = parser.parse_args()
    try:
        build(ROOT / "dist", **vars(args))
    except ValueError as error:
        parser.error(str(error))
