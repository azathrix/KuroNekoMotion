"""Run the preview import workflow against a running editor using Playwright."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def drop_file(page, target, path):
    # Chromium reads the actual file. A synthetic JS File can hide MIME and
    # protected drag-data behavior that differs between dragover and drop.
    target.scroll_into_view_if_needed()
    rect = target.bounding_box()
    session = page.context.new_cdp_session(page)
    try:
        for kind in ("dragEnter", "dragOver", "drop"):
            session.send("Input.dispatchDragEvent", {
                "type": kind,
                "x": rect["x"] + rect["width"] / 2,
                "y": rect["y"] + rect["height"] / 2,
                "data": {"items": [], "files": [str(path.resolve())], "dragOperationsMask": 1},
            })
    finally:
        session.detach()


def verify(page, folder):
    locate = page.locator
    root = locate(".an-row").first
    image = folder / "小黑.png"
    image.write_bytes((Path(__file__).resolve().parents[1] / "desktop/electron/icon.png").read_bytes())
    draft = locate(".pu-file-row").filter(has=page.get_by_text(image.stem, exact=True))
    ready = locate("#app:not([inert]) #canvasWrap.is-ready")
    saved = locate('#saveState[data-status="ok"]')

    locate("#pmNewToggle").click()
    locate("#pmNewName").fill("拖放检查")
    locate("#pmCreateConfirm").click()
    expect(ready).to_be_visible()
    drop_file(page, locate(".pu-file-list"), image)
    expect(draft).to_contain_text("待保存")
    expect(draft).to_be_focused()
    page.keyboard.press("Control+z")
    expect(draft).to_have_count(0)
    page.keyboard.press("Control+Shift+z")
    expect(draft).to_have_count(1)
    draft.drag_to(locate("#stageCanvas"))
    expect(locate(".an-row.primary-selection .tree-name")).to_have_text(image.stem)
    page.keyboard.press("Control+s")
    expect(saved).to_be_visible()
    expect(ready).to_be_visible()
    expect(draft).to_contain_text("纹理")

    # Reopen via the desktop welcome screen in the same isolated browser context.
    page.reload()
    locate("[data-pm-open]").click()
    expect(ready).to_be_visible()
    expect(draft).to_have_count(1)
    expect(locate(".an-row")).to_have_count(2)
    drop_file(page, root, image)
    expect(locate(".an-row")).to_have_count(3)
    locate("#undoBtn").click()
    expect(locate(".an-row")).to_have_count(2)

    locate('[data-pu-action="new"]').click()
    page.get_by_role("menuitem", name="新建文件夹…").click()
    locate("#projectAssetName").fill("角色")
    locate("#projectAssetAccept").click()
    expect(ready).to_be_visible()
    destination = locate(".pu-file-row").filter(has_text="角色")
    scene = locate(".pu-file-row").filter(has_text="主场景")
    scene.drag_to(destination)
    expect(scene).to_have_count(0)
    expect(draft).to_have_count(0)
    destination.dblclick()
    expect(scene).to_have_count(1)
    expect(draft).to_have_count(1)
    expect(locate(".drop-hint,.drop-blocked,.is-dragging,.toast.error")).to_have_count(0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:3000/")
    parser.add_argument("--channel", help="Use an installed browser, e.g. msedge or chrome")
    args = parser.parse_args()
    with sync_playwright() as pw, TemporaryDirectory() as folder:
        browser = pw.chromium.launch(channel=args.channel, headless=True)
        try:
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
            page.add_init_script("window.atelierHost={platform:'electron'}")
            page.goto(args.url)
            verify(page, Path(folder))
            if errors:
                raise RuntimeError("\n".join(errors))
            print("PASS file drop, draft placement, history, reload, hierarchy and folder move")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
