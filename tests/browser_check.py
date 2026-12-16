"""Optional smoke test. Install Playwright and Chromium, then run after building."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def snapshot_canvas(canvas):
    return canvas.evaluate("""async canvas => {
      for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
      return canvas.toDataURL();
    }""")


def check_canvas_redraw(canvas, before):
    assert canvas.evaluate("""(canvas, before) => new Promise(resolve => {
      const deadline = performance.now() + 2500;
      function check(now) {
        if (canvas.toDataURL() !== before) resolve(true);
        else if (now >= deadline) resolve(false);
        else requestAnimationFrame(check);
      }
      requestAnimationFrame(check);
    })""", before)


def check(browser, file, width):
    theme = "light" if width == 375 else "dark"
    page = browser.new_page(viewport=dict(width=width, height=820), reduced_motion="reduce", color_scheme=theme)
    errors, remote = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: remote.append(r.url) if not r.url.startswith("file:") else None)
    page.goto(file.as_uri())
    page.wait_for_timeout(200)
    assert not errors, errors
    assert page.locator("#play").inner_text() == "Play"
    assert page.locator(".minor").count() == 0
    page.locator("#next").click()
    assert "2 /" in page.locator("#status").inner_text()
    background = {"light": "rgb(241, 246, 245)", "dark": "rgb(9, 17, 22)"}
    assert page.locator("body").evaluate("body => getComputedStyle(body).backgroundColor") == background[theme]
    canvas = page.locator("canvas")
    before_theme = snapshot_canvas(canvas)
    next_theme = "dark" if theme == "light" else "light"
    page.emulate_media(color_scheme=next_theme)
    check_canvas_redraw(canvas, before_theme)
    assert page.locator("body").evaluate("body => getComputedStyle(body).backgroundColor") == background[next_theme]
    assert "2 /" in page.locator("#status").inner_text()
    assert page.locator("#play").inner_text() == "Play"
    page.locator(".node").first.click()
    assert page.locator("#status").text_content() == page.locator(".node").first.text_content()
    page.locator("#play").click()
    node = page.locator(".node").nth(1)
    before = node.bounding_box()
    page.locator("canvas").press("ArrowRight")
    page.wait_for_timeout(300)
    assert before != node.bounding_box()
    assert not remote and not errors, (remote, errors)
    print(file.name, width, "passed")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for scene in (ROOT / "examples").glob("*.json"):
            for width in [980, 375]:
                check(browser, ROOT / "dist" / (scene.stem + ".html"), width)
        browser.close()
