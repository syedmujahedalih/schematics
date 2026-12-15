"""Build client archives and offline examples. Run with Python 3.9+."""
from pathlib import Path
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "skills/animate-system"
sys.path.insert(0, str(SKILL / "scripts"))
from render import render


def build(out):
    out.mkdir(exist_ok=True, parents=True)
    manifest = ROOT / "plugin.json"
    interface = json.loads(manifest.read_text(encoding="utf-8"))["extensions"]["com.openai"]["interface"]
    icons = sorted({ROOT / interface[field] for field in ("logo", "composerIcon")})
    files = [SKILL / "SKILL.md", SKILL / "scripts/render.py",
             SKILL / "agents/openai.yaml", *sorted((SKILL / "assets").glob("*"))]
    for client in ("chatgpt", "claude"):
        portable = client == "chatgpt"
        paths = [manifest, *icons, *files] if portable else files
        with ZipFile(out / f"schematics-{client}.zip", "w") as archive:
            for path in paths:
                name = path.relative_to(ROOT if portable else ROOT / "skills")
                archive.writestr(ZipInfo(name.as_posix()), path.read_bytes(), ZIP_DEFLATED)
    for source in sorted((ROOT / "examples").glob("*.json")):
        doc = render(json.loads(source.read_text(encoding="utf-8")))
        (out / source.with_suffix(".html").name).write_text(doc, encoding="utf-8")


if __name__ == "__main__":
    build(ROOT / "dist")
