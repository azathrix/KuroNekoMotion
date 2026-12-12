// Shared by the scene, hierarchy, animation and project panels. Importing this
// module is safe in the model tests; a DOM is needed only when a menu is opened.
let active = null;

export function contextMenuPosition(x, y, width, height, viewportWidth, viewportHeight, gap = 8) {
  return {x: Math.max(gap, Math.min(x, viewportWidth - width - gap)),
    y: Math.max(gap, Math.min(y, viewportHeight - height - gap))};
}

export function closeContextMenu({restoreFocus = true} = {}) {
  if (!active) return;
  const {element, previous, outside, keydown, dismiss} = active;
  active = null;
  element.remove();
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('keydown', keydown, true);
  window.removeEventListener('resize', dismiss);
  window.removeEventListener('blur', dismiss);
  if (restoreFocus && previous?.isConnected) previous.focus?.({preventScroll:true});
}

export function isContextMenuOpen() { return !!active; }

export function openContextMenu({x, y, label = '操作', items = [], ignoreOutside = null}) {
  closeContextMenu({restoreFocus:false});
  const previous = document.activeElement;
  const element = document.createElement('div');
  element.className = 'context-menu';
  element.setAttribute('role', 'menu');
  element.setAttribute('aria-label', label);
  element.tabIndex = -1;
  const title = document.createElement('div');
  title.className = 'context-menu-title'; title.textContent = label;
  element.append(title);
  const choices = [];
  for (const item of items) {
    if (item.separator) {
      const separator = document.createElement('div');
      separator.className = 'context-menu-separator'; separator.setAttribute('role','separator');
      element.append(separator); continue;
    }
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'context-menu-item' + (item.danger ? ' danger' : '');
    button.setAttribute('role','menuitem'); button.tabIndex = -1;
    button.disabled = !!item.disabled || typeof item.action !== 'function';
    button.setAttribute('aria-disabled',String(button.disabled));
    if (item.reason) button.title = item.reason;
    const text = document.createElement('span'); text.textContent = item.label;
    button.append(text);
    if (item.shortcut) {
      const shortcut = document.createElement('kbd'); shortcut.textContent = item.shortcut;
      button.append(shortcut);
    }
    button.onclick = () => {
      if (button.disabled) return;
      closeContextMenu();
      try {
        Promise.resolve(item.action()).catch(reportError);
      } catch (error) { reportError(error); }
    };
    button.onpointermove = () => { if (!button.disabled) button.focus({preventScroll:true}); };
    element.append(button);
    if (!button.disabled) choices.push(button);
  }
  element.oncontextmenu = event => event.preventDefault();
  document.body.append(element);
  const box = element.getBoundingClientRect();
  const position = contextMenuPosition(Number.isFinite(x) ? x : 8, Number.isFinite(y) ? y : 8,
    box.width, box.height, window.innerWidth, window.innerHeight);
  element.style.left = position.x + 'px'; element.style.top = position.y + 'px';
  function outside(event) { if (!element.contains(event.target)&&!ignoreOutside?.(event.target)) closeContextMenu({restoreFocus:false}); }
  function dismiss() { closeContextMenu({restoreFocus:false}); }
  function keydown(event) {
    if (['Escape','Tab'].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation(); closeContextMenu(); return;
    }
    if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
      let index = choices.indexOf(document.activeElement);
      if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = choices.length - 1;
      else index = (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
      choices[index]?.focus({preventScroll:true});
    } else if (event.key === 'Enter' || event.code === 'Space') {
      event.preventDefault(); event.stopImmediatePropagation();
      if (choices.includes(document.activeElement)) document.activeElement.click();
    } else if (event.ctrlKey || event.metaKey || event.key.length === 1 || event.key === 'Delete' || event.key === 'Backspace') {
      // A menu has the keyboard, so Delete/Space must not edit the canvas behind it.
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }
  active = {element, previous, outside, keydown, dismiss};
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', keydown, true);
  window.addEventListener('resize', dismiss); window.addEventListener('blur', dismiss);
  (choices[0] || element).focus({preventScroll:true});
  return element;
}

function reportError(error) {
  document.dispatchEvent(new CustomEvent('atelier:menu-error', {detail:error?.message || String(error)}));
}
