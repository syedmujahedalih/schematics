"""Exercise the actual widget bundle inside a sandboxed MCP Apps test host."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from browser_check import check_canvas_redraw, snapshot_canvas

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
      hostContext:{theme:'light'}}});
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
    page = browser.new_page(reduced_motion="reduce", color_scheme="dark")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: print(msg.text[:300]) if msg.type == "error" else None)
    page.set_default_timeout(4000)
    page.set_content(HOST)
    page.evaluate("html => document.querySelector('iframe').srcdoc = html",
                  (ROOT / "dist/widget.html").read_text())
    page.wait_for_function("ready")
    widget = page.frame_locator("iframe")
    widget.locator('html[data-theme="light"]').wait_for()
    assert widget.locator("body").evaluate("body => getComputedStyle(body).backgroundColor") == "rgb(241, 246, 245)"
    for name in ["agents", "prefill", "kv-cache"]:
        scene = json.loads((ROOT / f"examples/{name}.json").read_text())
        scene["title"] += " </script> $&"
        page.evaluate("scene => show(scene)", scene)
        widget.get_by_text(scene["title"], exact=True).wait_for()
        assert widget.locator(".node").count() == len(scene["nodes"])
        widget.locator("#next").click()
        assert "2 /" in widget.locator("#status").inner_text()
    before_theme = snapshot_canvas(widget.locator("canvas"))
    page.evaluate("send({method:'ui/notifications/host-context-changed',params:{theme:'dark'}})")
    widget.locator('html[data-theme="dark"]').wait_for()
    check_canvas_redraw(widget.locator("canvas"), before_theme)
    assert "2 /" in widget.locator("#status").inner_text()
    assert widget.locator("#play").inner_text() == "Play"
    for fmt in ["JSON", "HTML"]:
        widget.get_by_text("Save " + fmt).click()
    page.wait_for_function("Object.keys(downloads).length === 2")
    assert json.loads(page.evaluate("downloads['application/json']")) == scene
    offline = page.evaluate("downloads['text/html']")
    page.set_content(offline)
    assert page.locator("h1").text_content() == scene["title"]
    assert page.locator(".node").count() == len(scene["nodes"])
    assert page.locator("body").evaluate("body => getComputedStyle(body).backgroundColor") == "rgb(9, 17, 22)"
    page.emulate_media(color_scheme="light")
    assert page.locator("body").evaluate("body => getComputedStyle(body).backgroundColor") == "rgb(241, 246, 245)"
    assert not errors, errors
    print("Widget initialization, host theme changes, scene replacement, playback and both exports passed")
    browser.close()
