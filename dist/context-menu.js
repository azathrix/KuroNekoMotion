// Shared by the scene, hierarchy, animation and project panels. Importing this
// module is safe in the model tests; a DOM is needed only when a menu is opened.
let active = null;

export function contextMenuPosition(x, y, width, height, viewportWidth, viewportHeight, gap = 8) {
  return {x: Math.max(gap, Math.min(x, viewportWidth - width - gap)),
    y: Math.max(gap, Math.min(y, viewportHeight - height - gap))};
}

export function closeContextMenu({restoreFocus = true} = {}) {
  if (!active) return;
  const {element, previous, outside, keydown, dismiss, closeChild} = active;
  active = null;
  closeChild();
  element.remove();
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('keydown', keydown, true);
  window.removeEventListener('resize', dismiss);
  window.removeEventListener('blur', dismiss);
  if (restoreFocus && previous?.isConnected) previous.focus?.({preventScroll:true});
}

export function isContextMenuOpen() { return !!active; }

export function openContextMenu({x, y, label = '操作', items = [], ignoreOutside = null, menuClass = ''}) {
  closeContextMenu({restoreFocus:false});
  const previous = document.activeElement;
  const element = document.createElement('div');
  element.className = 'context-menu '+menuClass;
  element.setAttribute('role', 'menu');
  element.setAttribute('aria-label', label);
  element.tabIndex = -1;
  const title = document.createElement('div');
  title.className = 'context-menu-title'; title.textContent = label;
  element.append(title);
  let child=null,hoverTimer;
  function closeChild(restore=false){
    clearTimeout(hoverTimer);
    if(!child)return;
    const {trigger,popup}=child;child=null;
    trigger.setAttribute('aria-expanded','false');popup.remove();
    if(restore)trigger.focus({preventScroll:true});
  }
  function expand(trigger,item,focus){
    clearTimeout(hoverTimer);
    if(child?.trigger!==trigger){
      closeChild();
      const popup=document.createElement('div');
      popup.className='context-menu context-submenu '+menuClass;
      popup.setAttribute('role','menu');popup.setAttribute('aria-label',item.label);
      popup.oncontextmenu=event=>event.preventDefault();
      popup.onpointerenter=()=>clearTimeout(hoverTimer);
      child={trigger,popup,choices:populate(popup,item.children)};
      trigger.setAttribute('aria-expanded','true');
      document.body.append(popup);
      const box=popup.getBoundingClientRect(),anchor=trigger.getBoundingClientRect(),parent=element.getBoundingClientRect();
      const left=parent.right+box.width>window.innerWidth-8?parent.left-box.width+2:parent.right-2;
      const position=contextMenuPosition(left,anchor.top-4,box.width,box.height,window.innerWidth,window.innerHeight);
      popup.style.left=position.x+'px';popup.style.top=position.y+'px';
    }
    if(focus)child.choices[0]?.focus({preventScroll:true});
  }
  function populate(container,entries){
    const choices=[];
    for (const item of entries) {
    if (item.separator) {
      const separator = document.createElement('div');
      separator.className = 'context-menu-separator'; separator.setAttribute('role','separator');
      container.append(separator); continue;
    }
    const submenu=container===element&&item.children?.length;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'context-menu-item' + (item.danger ? ' danger' : '');
    button.setAttribute('role','menuitem'); button.tabIndex = -1;
    button.disabled = !!item.disabled || (!submenu&&typeof item.action !== 'function');
    button.setAttribute('aria-disabled',String(button.disabled));
    if(typeof item.checked==='boolean'){
      button.setAttribute('role','menuitemcheckbox');button.setAttribute('aria-checked',String(item.checked));
    }
    if (item.reason) button.title = item.reason;
    const text = document.createElement('span'); text.textContent = item.label;
    button.append(text);
    if(submenu){
      button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
      const arrow=document.createElement('span');arrow.textContent='›';arrow.className='context-menu-arrow';arrow.setAttribute('aria-hidden','true');button.append(arrow);
    }else if (item.shortcut) {
      const shortcut = document.createElement('kbd'); shortcut.textContent = item.shortcut;
      button.append(shortcut);
    }
    button.onclick = () => {
      if (button.disabled) return;
      if(submenu){expand(button,item,true);return;}
      closeContextMenu();
      try {
        Promise.resolve(item.action()).catch(reportError);
      } catch (error) { reportError(error); }
    };
    button.onpointerenter=()=>{
      clearTimeout(hoverTimer);
      if(container!==element||child?.trigger===button)return;
      hoverTimer=setTimeout(()=>{if(!button.isConnected)return;if(submenu&&!button.disabled)expand(button,item,false);else closeChild();},150);
    };
    button.onpointermove = () => { if (!button.disabled&&button!==document.activeElement) button.focus({preventScroll:true}); };
    container.append(button);
    if (!button.disabled) choices.push(button);
    }
    return choices;
  }
  const rootChoices=populate(element,items);
  element.onscroll=()=>closeChild();
  element.oncontextmenu = event => event.preventDefault();
  document.body.append(element);
  const box = element.getBoundingClientRect();
  const position = contextMenuPosition(Number.isFinite(x) ? x : 8, Number.isFinite(y) ? y : 8,
    box.width, box.height, window.innerWidth, window.innerHeight);
  element.style.left = position.x + 'px'; element.style.top = position.y + 'px';
  function outside(event) { if (!element.contains(event.target)&&!child?.popup.contains(event.target)&&!ignoreOutside?.(event.target)) closeContextMenu({restoreFocus:false}); }
  function dismiss() { closeContextMenu({restoreFocus:false}); }
  function keydown(event) {
    const inside=child?.popup.contains(document.activeElement);
    const choices=inside?child.choices:rootChoices;
    clearTimeout(hoverTimer);
    if(event.key==='ArrowRight'&&document.activeElement?.getAttribute('aria-haspopup')==='menu'){
      event.preventDefault();event.stopImmediatePropagation();document.activeElement.click();return;
    }
    if(child&&['ArrowLeft','Escape'].includes(event.key)){
      event.preventDefault();event.stopImmediatePropagation();closeChild(true);return;
    }
    if (['Escape','Tab'].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation(); closeContextMenu(); return;
    }
    if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
      if(!inside)closeChild();
      let index = choices.indexOf(document.activeElement);
      if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = choices.length - 1;
      else index = (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
      choices[index]?.focus({preventScroll:true});
      choices[index]?.scrollIntoView?.({block:'nearest'});
    } else if (event.key === 'Enter' || event.code === 'Space') {
      event.preventDefault(); event.stopImmediatePropagation();
      if (choices.includes(document.activeElement)) document.activeElement.click();
    } else if (event.ctrlKey || event.metaKey || event.key.length === 1 || event.key === 'Delete' || event.key === 'Backspace') {
      // A menu has the keyboard, so Delete/Space must not edit the canvas behind it.
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }
  active = {element, previous, outside, keydown, dismiss, closeChild};
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', keydown, true);
  window.addEventListener('resize', dismiss); window.addEventListener('blur', dismiss);
  (rootChoices[0] || element).focus({preventScroll:true});
  return element;
}

function reportError(error) {
  document.dispatchEvent(new CustomEvent('atelier:menu-error', {detail:error?.message || String(error)}));
}
