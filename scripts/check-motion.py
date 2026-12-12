"""Exercise focus, interrupted gestures and UI motion against a running editor."""
import argparse

from playwright.sync_api import expect, sync_playwright


READY = '#app:not([inert]) #canvasWrap.is-ready'
ACTIVE = '.pu-tab-button[aria-selected=true]'


def settle(page):
    # Allow a style change to start, then await the actual finite animations.
    # A detached animation resolves its promise by cancellation, not completion.
    page.evaluate('''async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await frame(); await frame();
      await Promise.all(document.getAnimations().filter(a => a.playState === 'running' &&
        a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
      await frame();
    }''')


def events(page):
    settle(page)
    return page.evaluate('window.tabEvents.splice(0)')


def new_scene(page, name):
    page.keyboard.press('Control+n')
    page.locator('#newPresetName').fill(name)
    page.locator('#newPresetAccept').click()
    expect(page.locator('#fileName')).to_have_text(name)
    expect(page.locator(READY)).to_be_visible()


def verify_docks(page, reduced):
    locate = page.locator
    key = page.keyboard.press
    events(page)
    inspector = locate('#dockTab-inspector')
    properties = locate('#dockTab-property-animation')
    width = properties.bounding_box()['width']
    properties.locator('.ws-dock-tab-label').hover()
    assert properties.bounding_box()['width'] == width
    for tab in [properties, inspector] * 2:
        tab.locator('.ws-dock-tab-label').click()
        expect(tab).to_be_focused()
        expect(tab).to_have_attribute('aria-selected', 'true')
        observed = events(page)
        expected = [[ev, tab.get_attribute('id')] for ev in ('animationstart', 'animationend')]
        assert observed == ([] if reduced else expected), observed

    inspector.locator('.ws-dock-tab-label').dblclick()
    expect(locate('#dockZone-right.is-maximized')).to_be_visible()
    key('ArrowRight')
    expect(properties).to_be_focused()
    expect(locate('#dockZone-right.is-maximized')).to_be_visible()
    key('Escape')
    expect(properties).to_be_focused()
    key('ArrowLeft')
    expect(inspector).to_be_focused()
    expect(locate(READY)).to_be_visible()
    events(page)

    tree = locate('#dockZone-left #dockTab-hierarchy')
    grip = tree.locator('.ws-dock-tab-label').bounding_box()
    for cancel in (True, False):
        page.mouse.move(grip['x'] + 7, grip['y'] + 8)
        page.mouse.down()
        page.mouse.move(490, 285, steps=6)
        expect(locate('.ws-dock-overlay')).to_be_visible()
        if cancel:
            key('Escape')
        page.mouse.up()
        expect(locate('.ws-dock-overlay')).to_be_hidden()
        if cancel:
            expect(tree).to_be_visible()
            assert events(page) == []
    floating = locate('#floatingPanel-hierarchy')
    expect(floating.locator('#treeList')).to_be_visible()
    floating.locator('[data-float-action=dock]').click()
    expect(tree).to_be_focused()
    expect(locate('#dockZone-left #treeList')).to_be_visible()

    divider = locate('.ws-grip-left')
    initial = int(divider.get_attribute('aria-valuenow'))
    box = divider.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + 55
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 42, y, steps=4)
    expect(divider).to_have_attribute('aria-valuenow', str(initial + 42))
    key('Escape')
    page.mouse.up()
    expect(divider).to_have_attribute('aria-valuenow', str(initial))


def verify_demo(page, url, reduced):
    # Use the real web startup, including the service worker and bundled art.
    locate = page.locator
    key = page.keyboard.press
    page.goto(url, wait_until='networkidle')
    expect(locate(READY)).to_be_visible()
    expect(locate('#actionSelect')).to_have_value('showcase')
    locate('.dcc-menu-trigger', has_text='文件').click()
    page.get_by_text('打开示例与原画工具…', exact=True).click()
    locate('#motionDemoOption').click()
    expect(locate(READY)).to_be_visible()
    head = locate('.an-row[data-bone=head]')
    root = locate('.an-row').first
    root.locator('.tree-name').click()
    source = locate('[data-bone=hair_r] .tree-name').bounding_box()
    target = locate('[data-bone=upper_arm_l] .tree-name').bounding_box()
    page.evaluate('''window.dropStarts = 0; document.addEventListener('animationstart', e => {
        if (e.animationName === 'ui-target' && e.target.dataset.bone === 'upper_arm_l') window.dropStarts++;
    })''')
    page.mouse.move(source['x'] + 4, source['y'] + 5)
    page.mouse.down()
    page.mouse.move(target['x'] + 8, target['y'] + 7, steps=7)
    expect(locate('.is-drop-parent')).to_have_count(1)
    settle(page)
    page.mouse.move(target['x'] + 19, target['y'] + 7, steps=4)
    settle(page)
    assert page.evaluate('window.dropStarts') == (0 if reduced else 1)
    key('Escape')
    page.mouse.up()
    expect(locate('.is-drop-parent,.is-node-dragging,.is-drop-invalid')).to_have_count(0)
    expect(root).to_be_focused()
    key('ArrowDown')
    expect(locate('.an-row.primary-selection')).to_have_attribute('data-bone', 'root')
    original = head.element_handle()
    head.locator('[data-fold]').click()
    expect(head).to_have_attribute('aria-expanded', 'false')
    assert original.evaluate('e => e.isConnected')
    tree = locate('#treeList')
    scroll = tree.evaluate('e => {e.scrollTop=60;return e.scrollTop}')
    assert scroll > 0
    new_scene(page, '回到原处')
    locate('.pu-tab-button').nth(1).click()
    expect(head).to_have_attribute('aria-expanded', 'false')
    expect(locate(READY)).to_be_visible()
    assert tree.evaluate('e => e.scrollTop') == scroll

    playhead = locate('.t-playhead').first
    ruler = playhead.evaluate('e => e.parentElement.getBoundingClientRect()')
    page.mouse.move(ruler['x'] + 2, ruler['y'] + 6)
    page.mouse.down()
    for fraction in (.30, .55):
        page.mouse.move(ruler['x'] + ruler['width'] * fraction, ruler['y'] + 6, steps=4)
        assert abs(playhead.evaluate('e => parseFloat(e.style.left)') - fraction*100) < 1
    page.mouse.up()
    page.wait_for_function("() => navigator.serviceWorker.controller?.state === 'activated'")
    assert page.evaluate("async () => !!await caches.match('./ui-rows.js')")
    page.context.set_offline(True)
    page.reload()
    expect(locate(READY)).to_be_visible()
    expect(head).to_have_attribute('aria-expanded', 'false')
    assert tree.evaluate('e => e.scrollTop') == scroll


def verify(page, reduced):
    locate = page.locator
    key = page.keyboard.press
    locate('#pmNewToggle').click()
    locate('#pmCreateConfirm').click()
    expect(locate(READY)).to_be_visible()
    new_scene(page, '夜景')
    tabs = locate('.pu-tab-button')
    names = ['主场景', '夜景']
    expect(tabs).to_have_text(names)
    events(page)
    locate(ACTIVE).focus()
    for i, shortcut in enumerate(['ArrowLeft', 'ArrowRight', 'Home', 'End', 'ArrowLeft', 'ArrowRight']):
        key(shortcut)
        name = names[i % 2]
        expect(locate('#fileName')).to_have_text(name)
        expect(locate(READY)).to_be_visible()
        expect(locate(ACTIVE)).to_have_text(name)
        expect(locate(ACTIVE)).to_be_focused()
        received = events(page)
        assert received == ([] if reduced else [['animationstart', name], ['animationend', name]]), received

    for shortcut, order in [('Alt+ArrowLeft', names[::-1]), ('Alt+ArrowRight', names)]:
        key(shortcut)
        expect(tabs).to_have_text(order)
        expect(locate(READY)).to_be_visible()
        expect(locate(ACTIVE)).to_be_focused()
        expect(locate(ACTIVE)).to_have_text('夜景')
    assert events(page) == []

    # A control that temporarily takes focus during a write wins, even if it
    # goes away before storage completes and focus returns to the page body.
    page.evaluate('''() => {
      const app = document.querySelector('#app');
      const observer = new MutationObserver(() => {
        if (!app.inert) return;
        observer.disconnect();
        const other = document.createElement('button');
        document.body.append(other); other.focus(); other.remove();
        window.focusChanged = true;
      });
      observer.observe(app,{attributes:true,attributeFilter:['inert']});
    }''')
    key('Home')
    expect(locate('#fileName')).to_have_text('主场景')
    expect(locate(READY)).to_be_visible()
    assert page.evaluate('window.focusChanged && document.activeElement === document.body')
    tabs.last.click()
    expect(locate('#fileName')).to_have_text('夜景')
    expect(locate(READY)).to_be_visible()
    events(page)

    # Unrelated updates and redundant selection must not replay the underline.
    locate(ACTIVE).click()
    search = locate('.pu-search input')
    search.fill('主场景')
    expect(locate('.pu-file-row')).to_have_count(1)
    expect(search).to_be_focused()
    search.fill('')
    assert events(page) == []
    for i in range(4):
        tabs.nth(i % 2).click()
        expect(locate('#fileName')).to_have_text(names[i % 2])
        expect(locate(READY)).to_be_visible()
    observed = events(page)
    expect(locate(ACTIVE)).to_have_text('夜景')
    if reduced:
        assert observed == [], observed
    else:
        assert observed[-1:] == [['animationend', '夜景']], observed

    # Cancel a real Chromium drag over the right edge of the selected tab.
    a, b = [tabs.nth(i).bounding_box() for i in range(2)]
    page.mouse.move(a['x'] + 12, a['y'] + 12)
    page.mouse.down()
    page.mouse.move(b['x'] + b['width'] - 3, b['y'] + 12, steps=8)
    expect(locate('.pu-document-tab.drop-after')).to_have_count(1)
    key('Escape')
    page.mouse.up()
    expect(locate('.drop-before,.drop-after,.is-dragging')).to_have_count(0)
    expect(tabs).to_have_text(names)
    assert events(page) == []
    key('Control+n')
    expect(locate('#newPresetTypeSearch')).to_be_focused()
    locate('#newPresetName').fill('暂存文本')
    locate('#newPresetName').dispatch_event('keydown', {'key':'Enter', 'isComposing':True})
    expect(locate('#newPresetName')).to_be_focused()
    key('Escape')
    expect(locate('#newPresetName')).to_have_count(0)
    expect(tabs).to_have_text(names)

    verify_docks(page, reduced)

    tabs.first.click()
    expect(locate('#fileName')).to_have_text('主场景')
    expect(locate(READY)).to_be_visible()
    events(page)
    resource = locate('.pu-file-row').first.element_handle()
    active = locate(ACTIVE).element_handle()
    field = locate('#nodeSceneX')
    field.fill('37')
    key('Tab')
    expect(locate('#nodeSceneY')).to_be_focused()
    expect(locate('.pu-document-tab.is-active .pu-dirty-dot')).to_have_count(1)
    locate(ACTIVE).focus()
    key('Delete')
    expect(locate('#closePresetCancel')).to_be_visible()
    expect(locate('#dialogRoot :focus')).to_have_count(1)
    key('Escape')
    expect(locate(ACTIVE)).to_be_focused()
    expect(tabs).to_have_text(names)
    locate('#nodeSceneY').fill('18.5')
    key('Control+s')
    expect(locate('#saveState[data-status=ok]')).to_be_visible()
    expect(locate(READY)).to_be_visible()
    expect(locate('#nodeSceneY')).to_be_focused()
    expect(locate('#nodeSceneY')).to_have_value('18.5')
    expect(locate('.pu-document-tab.is-active .pu-dirty-dot')).to_have_count(0)
    expect(field).to_have_value('37')
    assert resource.evaluate('e => e.isConnected') and active.evaluate('e => e.isConnected')
    assert events(page) == []
    before = locate('#timeDisplay').inner_text()
    locate('#playBtn').click()
    expect(locate('#timeDisplay')).not_to_have_text(before)
    locate('#playBtn').click()
    page.reload()
    locate('[data-pm-open]').click()
    expect(locate(READY)).to_be_visible()
    expect(field).to_have_value('37')
    expect(locate('#nodeSceneY')).to_have_value('18.5')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3000/')
    parser.add_argument('--channel', help='Installed browser channel, e.g. msedge')
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel, headless=True)
        try:
            for reduced, width, scale in [(False, 1440, 1), (True, 1024, 1.25), (False, 1024, 1.5)]:
                options = dict(viewport={'width': width, 'height': 800}, device_scale_factor=scale,
                               reduced_motion='reduce' if reduced else 'no-preference')
                page = browser.new_page(**options)
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
                page.add_init_script('''window.atelierHost = {platform:'electron'};
                  window.tabEvents = [];
                  for (const type of ['animationstart', 'animationend']) {
                    document.addEventListener(type, e => {
                      if (e.animationName === 'ui-tab') window.tabEvents.push([type,
                        e.target.id || e.target.querySelector('.pu-tab-name')?.textContent]);
                    }, true);
                  }''')
                page.goto(args.url, wait_until='networkidle')
                verify(page, reduced)
                page.close()
                page = browser.new_page(**options)
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
                verify_demo(page, args.url, reduced)
                if errors:
                    raise RuntimeError('\n'.join(errors))
                page.close()
                print(f'PASS tabs, docks, cancel, focus, save, playback, tree and offline reload at {width}px, DPR {scale}, reduced={reduced}')
        finally:
            browser.close()


if __name__ == '__main__':
    main()
