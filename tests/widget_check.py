"""Exercise the actual widget bundle inside a sandboxed MCP Apps test host."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HOST = """
<iframe title="Schematics" sandbox="allow-scripts" width="375" height="780"></iframe>
<script>
const child = document.querySelector('iframe').contentWindow;
const send = data => child.postMessage({jsonrpc:'2.0', ...data}, '*');
const show = scene => send({method:'ui/notifications/tool-result',
  params:{content:[],structuredContent:{scene}}});
const downloads = {};
let ready = false;
window.onmessage = ({data,source}) => {
  if (source !== child) return;
  if (data.method === 'ui/initialize') {
    send({id:data.id,result:{protocolVersion:data.params.protocolVersion,
      hostInfo:{name:'test',version:'1'},hostCapabilities:{downloadFile:{}},
      hostContext:{theme:'dark'}}});
  } else if (data.method === 'ui/notifications/initialized') {
    ready = true;
  } else if (data.method === 'ui/download-file') {
    const resource = data.params.contents[0].resource;
    downloads[resource.mimeType] = resource.text;
    send({id:data.id,result:{}});
  }
};
</script>
"""

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    page = browser.new_page(reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: print(msg.text[:300]) if msg.type == "error" else None)
    page.set_default_timeout(4000)
    page.set_content(HOST)
    page.evaluate("html => document.querySelector('iframe').srcdoc = html",
                  (ROOT / "dist/widget.html").read_text())
    page.wait_for_function("ready")
    widget = page.frame_locator("iframe")
    for name in ["agents", "prefill"]:
        scene = json.loads((ROOT / f"examples/{name}.json").read_text())
        scene["title"] += " </script> $&"
        page.evaluate("scene => show(scene)", scene)
        widget.get_by_text(scene["title"], exact=True).wait_for()
        assert widget.locator(".node").count() == len(scene["nodes"])
        widget.locator("#next").click()
        assert "2 /" in widget.locator("#status").inner_text()
    for fmt in ["JSON", "HTML"]:
        widget.get_by_text("Save " + fmt).click()
    page.wait_for_function("Object.keys(downloads).length === 2")
    assert json.loads(page.evaluate("downloads['application/json']")) == scene
    offline = page.evaluate("downloads['text/html']")
    page.set_content(offline)
    assert page.locator("h1").text_content() == scene["title"]
    assert page.locator(".node").count() == len(scene["nodes"])
    assert not errors, errors
    print("Widget initialization, scene replacement, playback and both exports passed")
    browser.close()
