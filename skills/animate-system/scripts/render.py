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
    if isinstance(raw, dict) and "layout" in raw:
        return normalize_stack(raw)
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


# The layered "stack" layout. Mirrors normalizeStack in server/scene.ts.
COLORS = "amber teal coral blue violet slate".split()
PLACES = "left right front stack cells pool".split()
KINDS = "module table note".split()
FLOOR_SLOTS = dict(left=6, right=4, front=4)


def integer(value, key, low, high):
    check(isinstance(value, int) and not isinstance(value, bool) and low <= value <= high,
          f"{key} must be a whole number from {low} to {high}")
    return value


def span(value, key, limit, what="column"):
    check(isinstance(value, list) and len(value) == 2, f"{key} must be a [first, last] pair")
    for x in value:
        integer(x, key, 0, 31)
    check(value[0] <= value[1] < limit, f"{key}: use a {what} range [first, last] within 0 to {limit-1}")
    return value


def texts(value, key, limit, low, high):
    check(isinstance(value, list) and low <= len(value) <= high, f"{key} needs {low} to {high} entries")
    return [string(x, key, limit) for x in value]


def ident(value, key):
    check(isinstance(value, str) and len(value) <= 32 and re.fullmatch("[a-z][a-z0-9-]*", value),
          f"{key} must be a lowercase id")
    return value


def normalize_stack(raw):
    fields(raw, "title layout stack nodes steps", "scene")
    check(raw.get("layout") == "stack", "layout must be stack")
    title = string(raw.get("title"), "title", 80)
    stack, nodes, steps = raw.get("stack"), raw.get("nodes"), raw.get("steps")
    fields(stack, "layers columns group groupLabel lanes states slots start transcript", "stack")
    layers = texts(stack.get("layers"), "stack.layers", 14, 1, 6)
    columns = integer(stack.get("columns"), "stack.columns", 1, 32)
    check(isinstance(nodes, list) and 2 <= len(nodes) <= 12, "Use 2 to 12 nodes")
    check(isinstance(steps, list) and 1 <= len(steps) <= 40, "Use 1 to 40 steps")
    out = dict(layers=layers, columns=columns,
               group=integer(stack["group"], "stack.group", 1, 16) if "group" in stack else columns)
    if "groupLabel" in stack:
        check("group" in stack, "groupLabel needs group")
        out["groupLabel"] = string(stack["groupLabel"], "stack.groupLabel", 10)
    out["lanes"] = texts(stack["lanes"], "stack.lanes", 3, 1, 3) if "lanes" in stack else [""]
    raw_states = stack.get("states")
    check(isinstance(raw_states, list) and 1 <= len(raw_states) <= 6, "stack.states needs 1 to 6 states")
    states, state_list = {}, []
    for index, item in enumerate(raw_states):
        fields(item, "id label color outline", f"state {index+1}")
        key = ident(item.get("id"), "state id")
        check(key not in states and key != "clear", "Use distinct state IDs other than clear")
        states[key] = index
        check(item.get("color") in COLORS, f"color must be one of {COLORS}")
        entry = dict(id=key, label=string(item.get("label"), "state label", 40), color=item["color"])
        if "outline" in item:
            check(isinstance(item["outline"], bool), "outline must be true or false")
            entry["outline"] = item["outline"]
        state_list.append(entry)
    out["states"] = state_list
    slots = integer(stack["slots"], "stack.slots", 1, 32) if "slots" in stack else 0

    ids, items, counts, used = {}, [], {}, set()
    for index, node in enumerate(nodes):
        where = f"node {index+1}"
        fields(node, "id label detail icon place layer kind header", where)
        key = ident(node.get("id"), "id")
        check(key not in ids, f"Invalid or duplicate id {key}")
        ids[key] = index
        icon = node.get("icon", "Plan")
        check(icon in ICONS, f"Unknown icon {icon}. Try one of {ICONS}")
        place, kind = node.get("place", "left"), node.get("kind", "module")
        check(place in PLACES, f"{where}: place must be one of {PLACES}")
        check(kind in KINDS, f"{where}: kind must be one of {KINDS}")
        item = dict(label=string(node.get("label"), "label", 18),
                    detail=string(node.get("detail"), "detail", 320), icon=icon, place=place)
        if "layer" in node:
            layer = integer(node["layer"], f"{where} layer", 1, 6)
            check(place == "stack" and layer <= len(layers),
                  f"Component {key}: layer needs place stack and a layer from 1 to {len(layers)}")
            item["layer"] = layer
        item["kind"] = kind
        if "header" in node:
            check(kind == "table", f"Component {key}: header needs kind table")
            item["header"] = texts(node["header"], f"{where} header", 8, 1, 3)
        counts[place] = counts.get(place, 0) + 1
        if place == "stack":
            slot = str(item.get("layer", "all"))
            check(slot not in used, f"Component {key}: each layer, and the whole stack, takes one component")
            used.add(slot)
        check(kind == "module" or place in ("left", "right", "front"),
              f"Component {key}: tables and notes go on the floor")
        items.append(item)
    # The slot panel takes the front's two outer positions.
    limits = dict(FLOOR_SLOTS, cells=1, pool=1)
    if counts.get("pool"):
        limits["front"] -= 2
    for place, limit in limits.items():
        check(counts.get(place, 0) <= limit, f"Place at most {limit} components on {place}")
    check(bool(counts.get("pool")) == bool(slots), "A slot panel needs stack.slots and one component with place pool")

    def paints(value, where):
        check(isinstance(value, list) and len(value) <= 12, f"{where}: use at most 12 paints")
        result = []
        for item in value:
            fields(item, "cells layers base slots tags state", f"{where} paint")
            check(sum(k in item for k in ("cells", "base", "slots")) == 1,
                  f"{where}: each paint needs exactly one of cells, base or slots")
            state = item.get("state")
            check(state == "clear" or state in states, f"{where}: unknown state {state}")
            entry = {}
            if "cells" in item:
                entry["cells"] = span(item["cells"], where, columns)
            if "layers" in item:
                check("cells" in item, f"{where}: layers go with cells")
                pair = item["layers"]
                check(isinstance(pair, list) and len(pair) == 2 and all(isinstance(x, int) and 1 <= x <= 6 for x in pair),
                      f"{where}: layers must be a [first, last] pair from 1 to 6")
                span([x - 1 for x in pair], where, len(layers), "layer")
                entry["layers"] = pair
            if "base" in item:
                entry["base"] = span(item["base"], where, columns)
            if "slots" in item:
                check(isinstance(item["slots"], list) and 1 <= len(item["slots"]) <= 32, f"{where}: slots needs 1 to 32 entries")
                for x in item["slots"]:
                    integer(x, f"{where} slot", 0, 31)
                    check(x < slots, f"{where}: slot outside the panel")
                entry["slots"] = item["slots"]
            if "tags" in item:
                tags = texts(item["tags"], f"{where} tags", 4, 0, 32)
                check(len(tags) == len(item.get("slots", [])), f"{where}: give one tag per slot")
                entry["tags"] = tags
            entry["state"] = -1 if state == "clear" else states[state]
            result.append(entry)
        return result

    out["slots"] = slots
    out["start"] = paints(stack.get("start", []), "stack.start")
    transcript = stack.get("transcript")
    check(transcript is None or transcript in ids, "transcript needs a known component")
    out["transcript"] = ids[transcript] if transcript is not None else -1
    tables = {key for key, index in ids.items() if items[index]["kind"] == "table"}

    pairs, frames = [], []
    for index, step in enumerate(steps):
        where = f"Step {index+1}"
        fields(step, "text links phase paint fill pulse focus enter exit rows say", f"step {index+1}")
        links, active, blocked = step.get("links"), [], []
        check(isinstance(links, list) and 1 <= len(links) <= 12, f"{where} needs 1 to 12 links")
        for link in links:
            check(isinstance(link, list) and (len(link) == 2 or (len(link) == 3 and link[2] == "blocked"))
                  and all(isinstance(x, str) and x in ids for x in link[:2]),
                  f"{where} needs pairs of known ids, optionally with \"blocked\", got {link}")
            pair = [ids[x] for x in link[:2]]
            check(pair[0] != pair[1], f"{where} needs two distinct, known components for each link")
            if pair not in pairs:
                pairs.append(pair)
            number = pairs.index(pair)
            check(number not in active, f"Duplicate link at step {index+1}")
            active.append(number)
            if len(link) == 3:
                blocked.append(number)
        frame = dict(text=string(step.get("text"), "text", 220))
        if "phase" in step:
            frame["phase"] = string(step["phase"], "phase", 24)
        if "fill" in step:
            check(step["fill"] in ("up", "down"), f"{where}: fill must be up or down")
            frame["fill"] = step["fill"]
        for key in ("pulse", "focus", "enter"):
            if key in step:
                frame[key] = span(step[key], where, columns)
        if "exit" in step:
            integer(step["exit"], f"{where} exit", 0, 31)
            check(step["exit"] < columns, f"{where}: exit outside the columns")
            frame["exit"] = step["exit"]
        if "say" in step:
            frame["say"] = string(step["say"], "say", 24)
            check(transcript is not None, f"{where}: say needs stack.transcript")
        frame.update(active=active, blocked=blocked, paint=paints(step.get("paint", []), where))
        rows = step.get("rows", {})
        check(isinstance(rows, dict), f"{where}: rows must be an object")
        table_rows = {}
        for key, value in rows.items():
            check(key in tables, f"{where}: rows need a table component, not {key}")
            check(isinstance(value, list) and len(value) <= 6, f"{where}: use at most 6 rows")
            table_rows[str(ids[key])] = [texts(row, f"{where} row", 10, 1, 3) for row in value]
        frame["rows"] = table_rows
        frames.append(frame)
    check(len({n for pair in pairs for n in pair}) == len(nodes), "Every node must participate in the trace")
    return dict(title=title, layout="stack", stack=out, nodes=items, edges=pairs, steps=frames)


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
