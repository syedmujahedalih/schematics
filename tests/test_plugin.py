import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from scripts.build import ROOT, build
from render import normalize, render


class PluginTests(unittest.TestCase):
    def setUp(self):
        self.scene = json.loads((ROOT / "examples/agents.json").read_text(encoding="utf-8"))

    def test_parallel_and_retry(self):
        frames = normalize(self.scene)["steps"]
        self.assertEqual(len(frames[3]["active"]), 2)
        self.assertEqual(frames[3]["active"], frames[7]["active"])

    def test_invalid_data(self):
        for links in [[["issue", "unknown"]], [["issue", "issue"]], [], [["lead","issue"]]*2]:
            self.scene["steps"][0]["links"] = links
            with self.assertRaises(ValueError):
                normalize(self.scene)

    def test_duplicate_ids(self):
        self.scene["nodes"][0]["id"] = "worker"
        with self.assertRaises(ValueError):
            normalize(self.scene)

    def test_hub_output_unchanged(self):
        data = normalize(self.scene)
        self.assertEqual(set(data), {"title", "nodes", "edges", "steps"})
        self.assertTrue(all(set(step) == {"text", "active"} for step in data["steps"]))

    def test_stack_examples(self):
        for name in ("kv-cache", "network"):
            scene = json.loads((ROOT / f"examples/{name}.json").read_text(encoding="utf-8"))
            data = normalize(scene)
            self.assertEqual(data["layout"], "stack")
            self.assertEqual(len(data["stack"]["states"]), len(scene["stack"]["states"]))
            self.assertTrue(any(step["blocked"] for step in data["steps"]) or name == "network")
            for step in data["steps"]:
                for key in step["rows"]:
                    self.assertEqual(data["nodes"][int(key)]["kind"], "table")
        kv = normalize(json.loads((ROOT / "examples/kv-cache.json").read_text(encoding="utf-8")))
        self.assertEqual(kv["stack"]["lanes"], ["K", "V"])
        self.assertEqual(kv["stack"]["group"], 4)

    def test_stack_invalid(self):
        base = json.loads((ROOT / "examples/network.json").read_text(encoding="utf-8"))
        def edit(change):
            scene = json.loads(json.dumps(base))
            change(scene)
            return scene
        cases = [
            lambda s: s["steps"][0]["paint"][0].update(state="unknown"),
            lambda s: s["steps"][0]["paint"][0].update(base=[0, 1]),
            lambda s: s["steps"][0]["paint"][0].update(cells=[0, 10]),
            lambda s: s["steps"][0]["paint"][0].update(layers=[1, 5]),
            lambda s: s["nodes"][0].update(layer=1),
            lambda s: s["nodes"][5].update(place="stack"),
            lambda s: s["nodes"][1].update(layer=3),
            lambda s: s["nodes"].extend([dict(id=f"x{i}", label="X", detail="X", place="front") for i in range(2)]),
            lambda s: s["stack"].pop("transcript"),
            lambda s: s["steps"][0].update(rows={"app": [["a"]]}),
            lambda s: s["steps"][0]["links"][0].append("stuck"),
            lambda s: s["stack"].pop("slots"),
            lambda s: s["stack"]["states"].append(dict(id="clear", label="Clear", color="blue")),
            lambda s: s["steps"][0].update(exit=10),
            lambda s: s["stack"].update(groupLabel="page"),
            lambda s: s.update(layout="grid"),
        ]
        for index, change in enumerate(cases):
            with self.subTest(case=index), self.assertRaises(ValueError):
                normalize(edit(change))

    def test_untrusted_text(self):
        self.scene["title"] = "</script><script>alert(1)</script>@@APP@@"
        html = render(self.scene)
        self.assertNotIn("<script>alert", html)
        self.assertIn(r"\u003c/script>", html)
        self.assertIn("@@APP@@", html)

    def test_versions(self):
        for key in ["name", "version", "description", "license"]:
            self.assertEqual(json.loads((ROOT/"plugin.json").read_text())[key],
                             json.loads((ROOT/".claude-plugin/plugin.json").read_text())[key])

    def test_remote_package(self):
        with TemporaryDirectory() as temp:
            out = Path(temp)
            endpoint = "https://schematics.example.com/mcp"
            build(out, endpoint, "https://example.com/terms", "https://example.com/demo")
            with ZipFile(out / "schematics-mcp.zip") as archive:
                server = json.loads(archive.read("mcp.json"))["mcpServers"]["schematics"]
                self.assertEqual(server["url"], endpoint)
                self.assertEqual(server["type"], "streamable-http")
                self.assertIn("skills/animate-system/SKILL.md", archive.namelist())
                self.assertIn("skills/animate-system/assets/three-LICENSE.txt", archive.namelist())
                for notice in ("LICENSE", "NOTICE"):
                    self.assertEqual(archive.read(notice), (ROOT / notice).read_bytes())
                manifest = json.loads(archive.read("plugin.json"))
                self.assertEqual(manifest["license"], "MIT")
                config = manifest["extensions"]["com.openai"]
                self.assertEqual(len(config["review"]["test_cases"]["positive"]), 5)
                self.assertEqual(len(config["review"]["test_cases"]["negative"]), 3)
                self.assertIn("termsOfServiceURL", config["interface"])
            with self.assertRaises(ValueError):
                build(out, "https://example.com/mcp?secret=key")

    def test_archives_in_isolation(self):
        with TemporaryDirectory() as temp:
            out = Path(temp)
            build(out)
            for client, prefix in [("chatgpt", "skills/"), ("claude", "")]:
                dest = out / client
                with ZipFile(out / f"schematics-{client}.zip") as archive:
                    self.assertIsNone(archive.testzip())
                    notice_prefix = "animate-system/" if client == "claude" else ""
                    for notice in ("LICENSE", "NOTICE"):
                        self.assertEqual(archive.read(notice_prefix + notice), (ROOT / notice).read_bytes())
                    self.assertIn(prefix + "animate-system/assets/three-LICENSE.txt", archive.namelist())
                    self.assertEqual("plugin.json" in archive.namelist(), client=="chatgpt")
                    if client == "chatgpt":
                        manifest = json.loads(archive.read("plugin.json"))
                        interface = manifest["extensions"]["com.openai"]["interface"]
                        self.assertLessEqual(len(interface["shortDescription"]), 30)
                        for field in ("logo", "composerIcon"):
                            self.assertIn(interface[field].removeprefix("./"), archive.namelist())
                        self.assertNotIn("mcp.json", archive.namelist())
                    archive.extractall(dest)
                root = dest / prefix / "animate-system"
                self.assertTrue((root / "SKILL.md").is_file())
                for scene in (ROOT / "examples").glob("*.json"):
                    result = dest / (scene.stem + ".html")
                    command = [sys.executable,root/"scripts/render.py",scene,result]
                    subprocess.run(command,check=True,capture_output=True,cwd=dest)
                    self.assertEqual(result.read_bytes(),(out/result.name).read_bytes())
                    self.assertNotEqual(subprocess.run(command,capture_output=True).returncode,0)
