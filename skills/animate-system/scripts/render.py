"""Build an offline Schematics diagram from a JSON scene. Python 3.9+."""
import argparse
import json
import re
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "assets"
ICONS = "Orchestrator Plan Build Test Review Deploy Monitor Queue Prefill Stream Evaluate Papers Web Query Report".split()


def check(ok, message):
    if not ok:
        raise ValueError(message)


def string(value, key, limit):
    check(isinstance(value, str) and value.strip() and len(value) <= limit,
          f"{key} must be nonempty text of at most {limit} characters")
    return value.strip()


def fields(obj, keys, where):
    check(isinstance(obj, dict), f"{where} must be an object")
    extra = set(obj).difference(keys.split())
    check(not extra, f"Unknown keys in {where}: {sorted(extra)}")


def normalize(raw):
    fields(raw, "title nodes steps", "scene")
    title = string(raw.get("title"), "title", 80)
    nodes, steps = raw.get("nodes"), raw.get("steps")
    check(isinstance(nodes, list) and 2 <= len(nodes) <= 9, "Use 2 to 9 nodes")
    check(isinstance(steps, list) and 1 <= len(steps) <= 40, "Use 1 to 40 steps")
    ids, items, pairs, frames = {}, [], [], []
    for index, node in enumerate(nodes):
        fields(node, "id label detail icon", f"node {index+1}")
        key = string(node.get("id"), "id", 32)
        check(re.fullmatch("[a-z][a-z0-9-]*", key) and key not in ids, f"Invalid or duplicate id {key}")
        ids[key] = index
        icon = node.get("icon", "Orchestrator" if not index else "Plan")
        check(icon in ICONS, f"Unknown icon {icon}. Try one of {ICONS}")
        items.append(dict(label=string(node.get("label"), "label", 18),
                          detail=string(node.get("detail"), "detail", 320), icon=icon))
    for index, step in enumerate(steps):
        fields(step, "text links", f"step {index+1}")
        links, active = step.get("links"), []
        check(isinstance(links, list) and 1 <= len(links) <= 12, f"Step {index+1} needs 1 to 12 links")
        for link in links:
            check(isinstance(link, list) and len(link)==2 and all(isinstance(x,str) and x in ids for x in link),
                  f"Step {index+1} needs pairs of known ids, got {link}")
            pair = [ids[x] for x in link]
            check(pair[0] != pair[1], "Show a self-retry as a round trip through another component")
            if pair not in pairs:
                pairs.append(pair)
            number = pairs.index(pair)
            check(number not in active, f"Step {index+1} repeats {link}")
            active.append(number)
        frames.append(dict(text=string(step.get("text"), "text", 220), active=active))
    check(len({n for pair in pairs for n in pair}) == len(nodes), "Every node must participate in the trace")
    return dict(title=title, nodes=items, edges=pairs, steps=frames)


def render(raw):
    scene = json.dumps(normalize(raw), ensure_ascii=True, separators=(",", ":")).replace("<", r"\u003c")
    parts = {key: (ASSETS / name).read_text(encoding="utf-8") for key, name in
             [("LIB", "three.js"), ("LICENSE", "three-LICENSE.txt"), ("APP", "viewer.js")]}
    parts["SCENE"] = scene
    template = (ASSETS / "viewer.html").read_text(encoding="utf-8")
    return re.sub(r"@@([A-Z]+)@@", lambda m: parts[m[1]], template)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scene", type=Path)
    parser.add_argument("output", type=Path, nargs="?")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--force", action="store_true", help="Replace an existing HTML output")
    args = parser.parse_args()
    try:
        raw = json.loads(args.scene.read_text(encoding="utf-8"))
        if args.check:
            normalize(raw)
            print("Valid scene")
            return
        check(args.output and args.output.suffix.lower()==".html", "Choose a .html output or pass --check")
        check(args.output.resolve()!=args.scene.resolve(), "Use a separate output file")
        result = render(raw)
        with args.output.open("w" if args.force else "x", encoding="utf-8") as f:
            f.write(result)
        print(args.output)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
