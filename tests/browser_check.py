"""Optional smoke test. Install Playwright and Chromium, then run after building."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def check(browser, file, width):
    page = browser.new_page(viewport=dict(width=width, height=820), reduced_motion="reduce")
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
