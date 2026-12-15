"""Check workspace view indicators and keyboard focus in headless Edge."""
import argparse
import re

from playwright.sync_api import expect, sync_playwright


SCENE = '#documentTabs .pu-document-tab.is-active'
RESOURCE_TAB = '#dockTab-resources'
TIMELINE_TAB = '#dockTab-animation'
GREY = 'rgb(105, 104, 106)'


def stripe(page, selector, color, pseudo='::before'):
    content, height, background = page.locator(selector).evaluate(
        '''(el, pseudo) => {
            const style = getComputedStyle(el, pseudo);
            return [style.content, style.height, style.backgroundColor];
        }''',
        pseudo,
    )
    assert (content, height, background) == ('""', '2px', color), (
        selector, content, height, background, color
    )


def current_view(page, selector):
    expect(page.locator('.editor-grid .is-view-focused')).to_have_count(1)
    expect(page.locator(selector)).to_have_class(re.compile(r'\bis-view-focused\b'))


def tab_to(page, selector, limit=30):
    for _ in range(limit):
        page.keyboard.press('Tab')
        if page.locator(selector).evaluate('(el) => document.activeElement === el'):
            return
    raise AssertionError(f'Tab did not reach {selector}')


def keyboard_surface(page, selector):
    surface = page.locator(selector)
    surface.focus()
    expect(surface).to_be_focused()
    assert surface.evaluate('(el) => el.matches(":focus-visible")'), selector
    expect(surface).to_have_css('outline-style', 'none')


def space_keeps_view(page, surface, view, tab, accent, pseudo='::before'):
    keyboard_surface(page, surface)
    page.keyboard.press('Space')
    current_view(page, view)
    expect(page.locator(surface)).to_have_css('outline-style', 'none')
    stripe(page, tab, accent, pseudo)
    page.keyboard.press('Space')


def run(page, url):
    page.goto(url, wait_until='networkidle')
    page.click('#pmExamples')
    page.click('#pmOpenDemo')
    page.click('#pmCreateConfirm')
    page.wait_for_selector('#app:not([inert]) #canvasWrap.is-ready')
    accent = page.locator('#app').evaluate('''app => {
        const swatch = document.createElement('span');
        swatch.style.color = 'var(--accent)';
        app.append(swatch);
        const color = getComputedStyle(swatch).color;
        swatch.remove();
        return color;
    }''')
    expect(page.locator(SCENE)).to_be_visible()
    original_document = page.locator(SCENE).get_by_role('tab').get_attribute('data-pu-open-tab')
    page.locator(SCENE).get_by_role('tab').click()
    current_view(page, '.ws-viewport')
    stripe(page, SCENE, accent, '::after')
    stripe(page, RESOURCE_TAB, GREY)
    stripe(page, TIMELINE_TAB, GREY)

    page.locator('[data-pu-action="new-tab"]').click()
    page.fill('#newPresetName', '焦点测试场景')
    page.click('#newPresetAccept')
    expect(page.locator('#documentTabs [role="tab"]')).to_have_count(2)
    expect(page.locator('[data-pu-action="new-tab"]')).to_be_enabled()
    active_document = page.locator('#documentTabs [role="tab"][aria-selected="true"]')
    active_document.focus()
    active_document.press('ArrowLeft')
    expect(active_document).to_have_attribute('data-pu-open-tab', original_document)
    expect(active_document).to_be_focused()
    stripe(page, SCENE, accent, '::after')
    assert page.locator('#documentTabs .pu-document-tab:not(.is-active)').evaluate(
        '(el) => getComputedStyle(el, "::after").content'
    ) == 'none'

    tab_to(page, '#stageCanvas')
    space_keeps_view(page, '#stageCanvas', '.ws-viewport', SCENE, accent, '::after')

    page.locator('#projectPanel .pu-footer').click()
    current_view(page, '#dockZone-project')
    stripe(page, RESOURCE_TAB, accent)
    stripe(page, SCENE, GREY, '::after')
    page.locator(RESOURCE_TAB).focus()
    page.keyboard.press('Tab')
    assert page.evaluate('document.activeElement.closest("#projectPanel") !== null')
    space_keeps_view(page, '.pu-file-list', '#dockZone-project', RESOURCE_TAB, accent)
    page.keyboard.press('Tab')
    search = page.locator('.pu-search input')
    search.focus()
    expect(search).to_be_focused()
    expect(page.locator('.pu-search')).to_have_css('border-top-color', accent)
    view_button = page.locator('[data-pu-view="list"]')
    view_button.focus()
    expect(view_button).to_have_css('outline-style', 'solid')
    expect(view_button).to_have_css('outline-color', accent)

    page.locator('#timelineTracks').click(position={'x': 5, 'y': 5})
    current_view(page, '#dockZone-bottom')
    stripe(page, TIMELINE_TAB, accent)
    stripe(page, RESOURCE_TAB, GREY)
    page.keyboard.press('Tab')
    space_keeps_view(page, '#timelineTracks', '#dockZone-bottom', TIMELINE_TAB, accent)

    page.click(RESOURCE_TAB, button='right')
    page.get_by_role('menuitem', name='停靠到底部右侧', exact=True).click()
    expect(page.locator('#dockZone-bottom ' + RESOURCE_TAB)).to_be_focused()
    current_view(page, '#dockZone-bottom')
    stripe(page, RESOURCE_TAB, accent)
    page.locator(RESOURCE_TAB).press('ArrowLeft')
    expect(page.locator(TIMELINE_TAB)).to_be_focused()
    stripe(page, TIMELINE_TAB, accent)
    assert page.locator(RESOURCE_TAB).evaluate(
        '(el) => getComputedStyle(el, "::before").content'
    ) == 'none'
    page.locator(RESOURCE_TAB).press('Enter')
    stripe(page, RESOURCE_TAB, accent)
    page.locator(RESOURCE_TAB + ' [data-tab-action="menu"]').press('Space')
    expect(page.get_by_role('menuitem', name='设为浮动窗口', exact=True)).to_be_visible()
    page.keyboard.press('Escape')

    page.click(RESOURCE_TAB, button='right')
    page.get_by_role('menuitem', name='设为浮动窗口', exact=True).click()
    resource_float = '#floatingPanel-resources'
    inspector_float = '#floatingPanel-inspector'
    resource_titlebar = resource_float + ' .ws-floating-titlebar'
    inspector_titlebar = inspector_float + ' .ws-floating-titlebar'
    expect(page.locator('#floatingTitle-resources')).to_be_focused()
    current_view(page, resource_float)
    stripe(page, resource_titlebar, accent)
    neutral_border = page.locator(resource_float).evaluate(
        '(el) => getComputedStyle(el).borderTopColor'
    )
    assert neutral_border != accent

    page.evaluate('''app.workspaceController.floatPanel(
        'inspector', {x: 1080, y: 12, width: 320, height: 380}
    )''')
    current_view(page, inspector_float)
    stripe(page, inspector_titlebar, accent)
    stripe(page, resource_titlebar, GREY)
    expect(page.locator(resource_float)).to_have_css('border-top-color', neutral_border)
    page.locator('#floatingTitle-resources').click()
    current_view(page, resource_float)
    stripe(page, resource_titlebar, accent)
    stripe(page, inspector_titlebar, GREY)
    stripe(page, SCENE, GREY, '::after')
    page.keyboard.press('Tab')
    dock_button = page.locator(resource_float + ' [data-float-action="dock"]')
    expect(dock_button).to_be_focused()
    expect(dock_button).to_have_css('outline-style', 'solid')
    dock_button.press('Space')
    expect(page.locator(RESOURCE_TAB)).to_be_focused()
    current_view(page, '#dockZone-bottom')
    stripe(page, RESOURCE_TAB, accent)
    expect(page.locator(resource_float)).to_be_hidden()

    page.keyboard.press('Shift+F')
    expect(page.locator('#app.ws-focused')).to_be_visible()
    keyboard_surface(page, '#stageCanvas')
    current_view(page, '.ws-viewport')
    stripe(page, SCENE, accent, '::after')
    page.keyboard.press('Escape')
    expect(page.locator('#wsFocusBtn')).to_be_focused()
    stripe(page, SCENE, accent, '::after')

    page.set_viewport_size({'width': 720, 'height': 880})
    page.click('#mobileLeftBtn')
    current_view(page, '#dockZone-left')
    stripe(page, '#dockTab-hierarchy', accent)
    page.click('#mobileLeftBtn')
    current_view(page, '.ws-viewport')
    stripe(page, SCENE, accent, '::after')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3000/')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='msedge', headless=True)
        try:
            page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
            page.set_default_timeout(8000)
            run(page, args.url)
        finally:
            browser.close()
    print('Workspace view focus passed in headless Edge.')


if __name__ == '__main__':
    main()
