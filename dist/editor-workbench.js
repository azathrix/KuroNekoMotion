import {icon} from './icons.js';
import {nodeClassName} from './scene-guards.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

// The shelf is a view of registered tools. It does not own document data or
// recreate tool availability rules in the interface.
export function createToolShelf({host,core,getContext,runTool}){
  host.classList.add('editor-tool-shelf');
  let filter='',signature='';
  host.innerHTML='<div class="tool-shelf-context"></div><label class="tool-shelf-search">'+icon('search',15)+'<input type="search" aria-label="搜索编辑工具" placeholder="搜索工具…" autocomplete="off"></label><div class="tool-shelf-list"></div><footer>点击任意工具打开对应窗口；选中相应节点或资源后即可直接编辑。</footer>';
  const search=host.querySelector('input'),list=host.querySelector('.tool-shelf-list'),heading=host.querySelector('.tool-shelf-context');
  function render(){
    const context=getContext(),node=context.project.bones.find(item=>item.id===context.selection?.nodeId);
    const tools=core.listTools().filter(tool=>[tool.title,tool.description,tool.group].join(' ').toLowerCase().includes(filter));
    const key=JSON.stringify([context.documentId,node?.id,node?.name,node?.kind,context.project.name,tools.map(tool=>[tool.id,tool.enabled,tool.reason]),filter]);
    if(key===signature)return;signature=key;
    heading.innerHTML='<strong>'+(node?esc(node.name)+' · '+esc(nodeClassName(node)):'未选择节点')+'</strong><span>当前场景：'+esc(context.project.name)+'</span>';
    let group='';
    list.innerHTML=tools.map(tool=>{
      const section=tool.group!==group?'<h3>'+esc(tool.group||'编辑工具')+'</h3>':'';group=tool.group;
      return section+'<button type="button" class="tool-shelf-item" data-editor-tool="'+esc(tool.id)+'" title="'+esc(tool.description||tool.title)+'">'+icon(tool.icon||'settings',18)+'<span><strong>'+esc(tool.title)+'</strong><small>'+esc(tool.enabled?tool.description:(tool.reason||tool.description))+'</small></span></button>';
    }).join('')||'<p class="tool-shelf-empty">没有匹配的工具。</p>';
  }
  const input=()=>{filter=search.value.trim().toLowerCase();render();};
  const click=event=>{const button=event.target.closest('[data-editor-tool]');if(button&&!button.disabled)runTool(button.dataset.editorTool);};
  search.addEventListener('input',input);list.addEventListener('click',click);render();
  return{render,focus(){search.focus();},dispose(){search.removeEventListener('input',input);list.removeEventListener('click',click);host.replaceChildren();}};
}
