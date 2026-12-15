import {icon} from './icons.js';

const labels={material:'特效材质',texture:'纹理',preset:'场景'};
const folderOf=item=>(item.path||'').split('/').slice(0,-1).join('/');
const order=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});

// Project thumbnails and local IDs may describe the same image. Prefer the
// scene's ID so selecting it goes through the same setter as the dropdown.
export function textureChoices(scene,assets){
  const local=new Map(),result=[];
  for(const [id,t] of Object.entries(scene.textures||{})){
    if(scene.fxEmbedded?.[id]||t.placeholder||t.instanceOwner||t.fxLinkTexture||!t.src)continue;
    local.set(t.src,{...t,id,kind:'texture',name:t.name||id});
  }
  for(const asset of assets){
    if(asset.kind!=='texture')continue;
    const item=local.get(asset.src);
    result.push(item?{...item,path:asset.path}:asset);
    local.delete(asset.src);
  }
  return result.concat([...local.values()]);
}

export function bindResourcePicker(select,{kind,items,host,stop,choose}){
  if(!host){
    host=document.createElement('span');host.className='resource-select';
    select.replaceWith(host);host.append(select);
  }
  const button=document.createElement('button');
  button.className='resource-browse';button.type='button';
  button.title='浏览资源库 · '+labels[kind];button.disabled=select.disabled;
  button.setAttribute('aria-label',button.title);button.setAttribute('aria-haspopup','dialog');
  host.prepend(button);
  button.onclick=e=>{
    e.preventDefault();
    if(select.matches(':disabled'))return;
    stop?.();
    openPicker(kind,items().filter(item=>item.kind===kind),select.value,item=>{
      if(!select.isConnected||select.matches(':disabled')||select.value===item.id)return;
      if(choose)return choose(item);
      select.value=item.id;
      if(select.value===item.id)select.dispatchEvent(new Event('change',{bubbles:true}));
    });
  };
}

function openPicker(kind,items,current,choose){
  const dialog=document.createElement('dialog');
  dialog.className='resource-picker';dialog.dataset.kind=kind;
  dialog.setAttribute('aria-labelledby','resourcePickerTitle');
  dialog.innerHTML=`<header><strong id="resourcePickerTitle">选择${labels[kind]}</strong>
    <button type="button" class="icon-btn" aria-label="关闭">${icon('x',15)}</button></header>
    <div class="rp-search">${icon('search',15)}<input type="search" placeholder="搜索名称或路径" aria-label="搜索资源" autofocus><output></output></div>
    <div class="rp-body"><nav aria-label="资源目录"></nav><div class="rp-grid" role="listbox" aria-label="可选资源" tabindex="0"></div></div>
    <footer><span></span><button class="btn secondary small">取消</button><button class="btn primary small">选择</button></footer>`;
  const $=s=>dialog.querySelector(s),search=$('input'),grid=$('.rp-grid'),info=$('footer span'),ok=$('.primary');
  const folders=new Set(['']);
  for(const item of items){
    let path=folderOf(item);
    while(path&&!folders.has(path)){folders.add(path);path=folderOf({path});}
  }
  let folder='',selected,visible=[];
  function select(index,scroll=true){
    grid.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    selected=visible[index];ok.disabled=!selected;
    if(!selected){info.textContent=info.title='';grid.removeAttribute('aria-activedescendant');return;}
    const tile=grid.children[index];
    tile.setAttribute('aria-selected','true');grid.setAttribute('aria-activedescendant',tile.id);
    info.textContent=info.title=tile.title;
    if(scroll)tile.scrollIntoView({block:'nearest'});
  }
  function finish(){
    if(!selected)return;
    dialog.close();choose(selected);
  }
  function render(){
    const q=search.value.trim().toLocaleLowerCase();
    visible=items.filter(item=>(!folder||item.path?.startsWith(folder+'/'))&&
      [item.name,item.path,item.ownerName].some(value=>value?.toLocaleLowerCase().includes(q)))
      .sort((a,b)=>order.compare(a.name,b.name)||order.compare(a.path,b.path));
    grid.replaceChildren();grid.scrollTop=0;
    $('output').textContent=visible.length+' 项';
    for(const [index,item] of visible.entries()){
      const tile=document.createElement('div'),preview=document.createElement('span'),name=document.createElement('span');
      tile.id='rp-item-'+index;tile.setAttribute('role','option');tile.setAttribute('aria-selected','false');
      tile.title=[item.path||item.name,item.ownerName,item.width&&item.height?item.width+' × '+item.height:'',
        item.active===false?'复制到当前场景':''].filter(Boolean).join(' · ');
      if(item.src){
        const image=document.createElement('img');image.alt='';image.loading='lazy';image.src=item.src;preview.append(image);
      }else if(kind==='material'){
        preview.className='pu-type-material';preview.style.setProperty('--swatch',item.color||'#ffffff');
      }else preview.innerHTML=icon('scene',26);
      name.textContent=item.name;tile.append(preview,name);
      tile.onclick=()=>{grid.focus({preventScroll:true});select(index,false);};
      tile.ondblclick=()=>{select(index,false);finish();};
      grid.append(tile);
    }
    if(!visible.length){
      const empty=document.createElement('p');
      empty.textContent=q?'没有匹配的资源':'没有可用的'+labels[kind];grid.append(empty);
    }
    const index=visible.findIndex(item=>item.id===current);
    select(index<0?0:index);
  }
  for(const path of [...folders].sort(order.compare)){
    const row=document.createElement('button');row.type='button';row.title=path||'全部资源';
    row.innerHTML=icon('folder',14);
    const name=document.createElement('span');name.textContent=path.split('/').pop()||'全部资源';row.append(name);
    row.style.paddingLeft=(8+Math.min(5,path.split('/').length-1)*12)+'px';
    row.setAttribute('aria-pressed',String(!path));
    row.onclick=()=>{
      $('nav [aria-pressed=true]').setAttribute('aria-pressed','false');
      folder=path;row.setAttribute('aria-pressed','true');render();
    };
    $('nav').append(row);
  }
  search.oninput=render;
  dialog.onkeydown=e=>{
    e.stopPropagation();
    if(e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();dialog.close();return;}
    if(e.target!==grid&&e.target!==search)return;
    if(e.key==='Enter'){e.preventDefault();finish();return;}
    if(!visible.length||e.target===search&&!['ArrowUp','ArrowDown'].includes(e.key))return;
    const columns=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowDown:columns,ArrowUp:-columns}[e.key];
    if(delta!==undefined){
      e.preventDefault();grid.focus();select(Math.max(0,Math.min(visible.length-1,visible.indexOf(selected)+delta)));
    }
  };
  $('header button').onclick=$('.secondary').onclick=()=>dialog.close();
  ok.onclick=finish;
  dialog.onclose=()=>dialog.remove();
  dialog.onpointerdown=e=>{if(e.target===dialog)dialog.close();};
  document.body.append(dialog);dialog.showModal();render();search.focus();
}
