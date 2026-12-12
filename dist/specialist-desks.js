import {icon} from './icons.js';
import {isSpatialNode,nodeClassName} from './scene-guards.js';
import {isInstanceChild,assertEditableNode,assertEditableLayer} from './scene-guards.js';
import {initialSkin} from './skin-tools.js';
import {resizeSkin,gradientSkin} from './skin-weights.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=value=>Number.isFinite(value)?String(Math.round(value*100)/100):'0';

function subtreeIds(project,rootId){
  const set=new Set([rootId]);
  let added=true;
  while(added){
    added=false;
    for(const n of project.bones||[])if(set.has(n.parent)&&!set.has(n.id)){set.add(n.id);added=true;}
  }
  return set;
}

/** Always-openable dockable Skeleton & Joint Binding window. */
export function createSkeletonDesk({
  host,getContext,selectNode,createBone,setBindMode,commit,
  openQuickRig,openMotionSeeds,openContacts,toast=()=>{},canEdit=()=>true
}){
  if(!host)throw Error('骨骼面板缺少宿主容器。');
  host.classList.add('specialist-desk','skeleton-desk');
  let signature='';

  function render(){
    const ctx=getContext(),project=ctx.project;
    if(!project){host.innerHTML='';return;}
    const bones=(project.bones||[]).filter(n=>(n.kind||'bone')==='bone');
    const editableBones=bones.filter(n=>!isInstanceChild(n)&&!n.locked);
    const selected=(project.bones||[]).find(n=>n.id===ctx.selection?.nodeId)||null;
    const isBoneSelected=!!selected&&(selected.kind||'bone')==='bone';
    const isRigMode=ctx.stage==='rig';
    const writable=canEdit();
    const readonlyBone=isBoneSelected&&(!writable||selected.locked||isInstanceChild(selected));

    const nextSig=JSON.stringify([
      ctx.documentId,ctx.revision,ctx.stage,writable,
      selected?.id,selected?.kind,selected?.name,selected?.locked,selected?.x,selected?.y,selected?.tipX,selected?.tipY,selected?.parent,
      bones.map(b=>[b.id,b.name,b.locked,!!isInstanceChild(b),Math.round((b.x||0)*10),Math.round((b.y||0)*10),Math.round((b.tipX||0)*10),Math.round((b.tipY||0)*10)])
    ]);
    if(nextSig===signature&&host.contains(host.ownerDocument?.activeElement))return;
    signature=nextSig;

    const boneLen=isBoneSelected?Math.hypot((selected.tipX||0)-(selected.x||0),(selected.tipY||0)-(selected.y||0)):0;
    const boneAngle=isBoneSelected?Math.atan2((selected.tipY||0)-(selected.y||0),(selected.tipX||0)-(selected.x||0))*180/Math.PI:0;
    const blockedParents=isBoneSelected?subtreeIds(project,selected.id):new Set();

    host.innerHTML=`
      <div class="sd-header">
        <div>
          <strong>骨骼与绑定</strong>
          <span>${bones.length} 个 Bone2D 关节${isRigMode?' · 正在编辑绑定姿势':''}</span>
        </div>
        <div class="sd-header-actions">
          <button type="button" class="btn ${isRigMode?'primary':'secondary'} small" data-sk-action="toggle-rig" ${!editableBones.length||!writable?'disabled':''} title="${editableBones.length?'在 2D 视口直接拖动关节起点与末端':'添加可编辑的 Bone2D 节点后启用'}">${isRigMode?'完成绑定':'绑定模式'}</button>
          <button type="button" class="btn secondary small" data-sk-action="add-bone" ${!writable?'disabled':''}>${icon('plus',13)}添加骨骼</button>
        </div>
      </div>

      ${isBoneSelected?`
        <section class="sd-section">
          <div class="sd-node-badge">
            <span class="an-ic an-bone">${icon('bone',16)}</span>
            <div><strong>${esc(selected.name)}</strong><small>Bone2D · ${esc(selected.id)}</small></div>
            ${isInstanceChild(selected)?'<span class="badge">引用只读</span>':selected.locked?'<span class="badge">已锁定</span>':''}
          </div>
          <div class="sd-grid">
            <label class="field"><span>起点 X</span><input class="input" type="number" step="0.5" data-sk-coord="x" value="${fmt(selected.x)}" ${readonlyBone?'disabled':''}></label>
            <label class="field"><span>起点 Y</span><input class="input" type="number" step="0.5" data-sk-coord="y" value="${fmt(selected.y)}" ${readonlyBone?'disabled':''}></label>
            <label class="field"><span>末端 X</span><input class="input" type="number" step="0.5" data-sk-coord="tipX" value="${fmt(selected.tipX)}" ${readonlyBone?'disabled':''}></label>
            <label class="field"><span>末端 Y</span><input class="input" type="number" step="0.5" data-sk-coord="tipY" value="${fmt(selected.tipY)}" ${readonlyBone?'disabled':''}></label>
          </div>
          <div class="sd-metrics">
            <span>长度 <strong>${fmt(boneLen)} px</strong></span>
            <span>朝向 <strong>${fmt(boneAngle)}°</strong></span>
          </div>
          ${selected.parent?`
            <label class="field">
              <span>父节点</span>
              <select class="input" data-sk-parent ${readonlyBone?'disabled':''}>
                ${(project.bones||[]).filter(item=>!item.instanceOwner&&!blockedParents.has(item.id)).map(item=>`<option value="${esc(item.id)}" ${item.id===selected.parent?'selected':''}>${esc(item.name)} (${nodeClassName(item)})</option>`).join('')}
              </select>
            </label>
          `:'<p class="sd-note">当前 Bone2D 是场景根节点。</p>'}
        </section>
      `:`
        <div class="sd-empty">
          ${icon('bone',24)}
          <strong>${bones.length?'未选中 Bone2D 节点':'当前场景还没有骨骼'}</strong>
          <p>${bones.length?'在节点树或下方列表中选择一个 Bone2D 节点，即可编辑关节轴心、末端与层级关系。':'添加 Bone2D 关节节点来驱动角色部件或柔性蒙皮变形。'}</p>
          <button type="button" class="btn primary small" data-sk-action="add-bone" ${!writable?'disabled':''}>${icon('plus',14)}在当前节点下创建 Bone2D</button>
        </div>
      `}

      ${bones.length?`
        <section class="sd-section">
          <div class="sd-section-title">场景中的骨骼（${bones.length}）</div>
          <div class="sd-list" role="listbox" aria-label="骨骼节点列表">
            ${bones.map(b=>{
              const active=b.id===selected?.id;
              const len=Math.round(Math.hypot((b.tipX||0)-(b.x||0),(b.tipY||0)-(b.y||0)));
              return `<button type="button" class="sd-list-row ${active?'is-selected':''}" data-sk-select="${esc(b.id)}" aria-selected="${active}">
                <span class="an-ic an-bone">${icon('bone',14)}</span>
                <span class="sd-row-name">${esc(b.name)}</span>
                <small>${isInstanceChild(b)?'引用':b.locked?'锁定':len+' px'}</small>
              </button>`;
            }).join('')}
          </div>
        </section>
      `:''}

      <section class="sd-section sd-tools-section">
        <div class="sd-section-title">骨架辅助工具</div>
        <div class="sd-tool-buttons">
          <button type="button" class="btn secondary small" data-sk-action="quick-rig" ${!writable?'disabled':''}>${icon('link',14)}骨架与关节整理…</button>
          <button type="button" class="btn secondary small" data-sk-action="motion-seeds" ${!writable?'disabled':''}>${icon('play',14)}动作起稿…</button>
          <button type="button" class="btn secondary small" data-sk-action="contacts" ${!bones.length||!writable?'disabled':''} title="${bones.length?'配置脚底接地与 IK 约束':'添加骨骼后可配置接地约束'}">${icon('fit',14)}脚底接地约束…</button>
        </div>
      </section>
    `;

    host.querySelectorAll('[data-sk-select]').forEach(btn=>{
      btn.onclick=()=>selectNode(btn.dataset.skSelect);
    });
    host.querySelectorAll('[data-sk-action="add-bone"]').forEach(btn=>{
      btn.onclick=()=>createBone();
    });
    const rigBtn=host.querySelector('[data-sk-action="toggle-rig"]');
    if(rigBtn)rigBtn.onclick=()=>setBindMode(!isRigMode);
    host.querySelectorAll('[data-sk-coord]').forEach(input=>{
      input.onchange=()=>{
        const val=input.valueAsNumber,key=input.dataset.skCoord;
        if(!Number.isFinite(val)){signature='';render();return;}
        commit('调整骨骼绑定坐标',doc=>{
          const target=assertEditableNode(doc,selected.id);
          if(!target||target.locked)throw Error('该骨骼节点已锁定。');
          target[key]=val;
        });
      };
    });
    const parentSel=host.querySelector('[data-sk-parent]');
    if(parentSel)parentSel.onchange=()=>{
      commit('调整骨骼父级',doc=>{
        const target=assertEditableNode(doc,selected.id);
        if(!target||target.locked)throw Error('该骨骼节点已锁定。');
        target.parent=parentSel.value;
      });
    };
    const qr=host.querySelector('[data-sk-action="quick-rig"]');
    if(qr)qr.onclick=()=>openQuickRig();
    const ms=host.querySelector('[data-sk-action="motion-seeds"]');
    if(ms)ms.onclick=()=>openMotionSeeds();
    const ct=host.querySelector('[data-sk-action="contacts"]');
    if(ct)ct.onclick=()=>openContacts();
  }

  render();
  return {render};
}

/** Always-openable dockable Mesh & Skin Weights window. */
export function createSkinDesk({
  host,getContext,selectLayer,importSprite,createBone,
  toggleWireframe,toggleWeightBrush,setBrushRadius,commit,openSkinStudio,toast=()=>{},canEdit=()=>true
}){
  if(!host)throw Error('蒙皮面板缺少宿主容器。');
  host.classList.add('specialist-desk','skin-desk');
  let signature='';

  function render(){
    const ctx=getContext(),project=ctx.project;
    if(!project){host.innerHTML='';return;}
    const writable=canEdit();
    const allLayers=(project.layers||[]).filter(l=>!l.carrier);
    const realLayers=allLayers.filter(l=>!project.textures?.[l.texture]?.placeholder);
    const skinnedCount=realLayers.filter(l=>l.skin).length;
    const spatialNodes=(project.bones||[]).filter(n=>isSpatialNode(n)&&!isInstanceChild(n));
    const boneNodes=spatialNodes.filter(n=>(n.kind||'bone')==='bone');

    const activeLayer=allLayers.find(l=>l.id===ctx.selection?.layerId)
      ||allLayers.find(l=>l.bone===ctx.selection?.nodeId)
      ||null;
    const isPlaceholder=activeLayer?!!project.textures?.[activeLayer.texture]?.placeholder:false;
    const readonlyLayer=!activeLayer||!writable||activeLayer.locked||isInstanceChild(activeLayer);
    const painting=ctx.tool==='weights';
    const radius=ctx.brushRadius||95;

    const nextSig=JSON.stringify([
      ctx.documentId,ctx.revision,ctx.mesh,ctx.tool,radius,writable,ctx.selection?.nodeId,
      activeLayer?.id,activeLayer?.name,activeLayer?.locked,isPlaceholder,
      activeLayer?.skin?.cols,activeLayer?.skin?.rows,
      allLayers.map(l=>[l.id,l.name,l.bone,!!l.skin,!!project.textures?.[l.texture]?.placeholder,!!isInstanceChild(l)]),
      spatialNodes.map(n=>[n.id,n.name,n.kind])
    ]);
    if(nextSig===signature&&host.contains(host.ownerDocument?.activeElement))return;
    signature=nextSig;

    host.innerHTML=`
      <div class="sd-header">
        <div>
          <strong>网格与蒙皮</strong>
          <span>${realLayers.length} 张贴图 · ${skinnedCount} 个柔性网格</span>
        </div>
        <div class="sd-header-actions">
          <button type="button" class="btn ${ctx.mesh?'primary':'secondary'} small" data-skn-action="wireframe" title="在主视口显示变形网格线">网格线</button>
          <button type="button" class="btn secondary small" data-skn-action="import-sprite" ${!writable?'disabled':''}>${icon('plus',13)}添加图片</button>
        </div>
      </div>

      ${activeLayer&&!isPlaceholder?`
        <section class="sd-section">
          <div class="sd-node-badge">
            <span class="an-ic an-sprite">${icon('image',16)}</span>
            <div>
              <strong>${esc(activeLayer.name)}</strong>
              <small>${Math.round(activeLayer.width)} × ${Math.round(activeLayer.height)} px · ${activeLayer.skin?`柔性网格 ${activeLayer.skin.cols}×${activeLayer.skin.rows}（${(activeLayer.skin.cols+1)*(activeLayer.skin.rows+1)} 顶点）`:'刚性单节点绑定'}</small>
            </div>
            ${isInstanceChild(activeLayer)?'<span class="badge">引用只读</span>':activeLayer.locked?'<span class="badge">已锁定</span>':''}
          </div>

          ${activeLayer.skin?`
            <div class="sd-grid">
              <label class="field"><span>网格列数 (2–16)</span><input class="input" type="number" min="2" max="16" step="1" data-skn-cols value="${activeLayer.skin.cols}" ${readonlyLayer?'disabled':''}></label>
              <label class="field"><span>网格行数 (2–16)</span><input class="input" type="number" min="2" max="16" step="1" data-skn-rows value="${activeLayer.skin.rows}" ${readonlyLayer?'disabled':''}></label>
            </div>
            <div class="sd-row-actions">
              <button type="button" class="btn ${painting?'primary':'secondary'} small" data-skn-action="brush" ${readonlyLayer?'disabled':''}>${icon('brush',14)}${painting?'完成画布涂抹':'在画布涂抹权重'}</button>
              <button type="button" class="btn ghost small" data-skn-action="remove-skin" ${readonlyLayer?'disabled':''}>恢复刚性绑定</button>
            </div>
            ${painting?`
              <div class="sd-brush-box">
                <label class="field">
                  <span>当前涂抹影响骨骼</span>
                  <select class="input" data-skn-bone>
                    ${spatialNodes.map(n=>`<option value="${esc(n.id)}" ${n.id===ctx.selection?.nodeId?'selected':''}>${esc(n.name)} (${nodeClassName(n)})</option>`).join('')}
                  </select>
                </label>
                <label class="field">
                  <span>笔刷半径 (${radius} px)</span>
                  <input type="range" min="20" max="220" value="${radius}" data-skn-radius>
                </label>
              </div>
            `:''}
          `:`
            <p class="sd-note">当前图片跟随所属节点刚性运动。启用柔性网格后，可让头发、衣摆、披风等部位受多根骨骼平滑驱动。</p>
            <button type="button" class="btn primary small full" data-skn-action="enable-skin" ${readonlyLayer?'disabled':''}>${icon('mesh',14)}启用柔性网格</button>
          `}

          <div class="sd-studio-box">
            ${spatialNodes.length>=2?`
              <button type="button" class="btn secondary small full" data-skn-action="open-studio" ${readonlyLayer?'disabled':''}>${icon('mesh',14)}打开双视图蒙皮工作台…</button>
            `:`
              <p class="sd-note">提示：添加至少一个 Bone2D 骨骼节点（使场景包含 ≥2 个空间控制节点）后，即可使用双视图权重画布与渐变权重。</p>
              <button type="button" class="btn secondary small full" data-skn-action="add-bone" ${!writable?'disabled':''}>${icon('bone',14)}添加 Bone2D 骨骼</button>
            `}
          </div>
        </section>
      `:`
        <div class="sd-empty">
          ${icon('mesh',24)}
          <strong>${!realLayers.length?'当前场景还没有图片贴图':isPlaceholder?'所选 Sprite2D 尚未指定贴图':'请选择一个带贴图的 Sprite2D 节点'}</strong>
          <p>${!realLayers.length?'先导入角色或道具的贴图部件，选中后即可在此划分变形网格并绘制骨骼权重。':isPlaceholder?'请先在检查器中为该 Sprite2D 指定图片，或选择下方已有贴图部件。':'在节点树或下方部件列表中点击需要蒙皮的图片节点。'}</p>
          <button type="button" class="btn primary small" data-skn-action="import-sprite" ${!writable?'disabled':''}>${icon('upload',14)}导入图片节点…</button>
        </div>
      `}

      ${allLayers.length?`
        <section class="sd-section">
          <div class="sd-section-title">场景中的图片部件（${allLayers.length}）</div>
          <div class="sd-list" role="listbox" aria-label="图片部件列表">
            ${allLayers.map(l=>{
              const active=l.id===activeLayer?.id;
              const emptyTex=!!project.textures?.[l.texture]?.placeholder;
              return `<button type="button" class="sd-list-row ${active?'is-selected':''}" data-skn-layer="${esc(l.id)}" aria-selected="${active}">
                <span class="an-ic an-sprite">${icon('image',14)}</span>
                <span class="sd-row-name">${esc(l.name)}</span>
                <small>${isInstanceChild(l)?'引用':emptyTex?'空贴图':l.skin?`网格 ${l.skin.cols}×${l.skin.rows}`:'刚性'}</small>
              </button>`;
            }).join('')}
          </div>
        </section>
      `:''}
    `;

    host.querySelector('[data-skn-action="wireframe"]')?.addEventListener('click',()=>toggleWireframe());
    host.querySelectorAll('[data-skn-action="import-sprite"]').forEach(btn=>{btn.onclick=()=>importSprite();});
    host.querySelector('[data-skn-action="add-bone"]')?.addEventListener('click',()=>createBone());
    host.querySelectorAll('[data-skn-layer]').forEach(btn=>{
      btn.onclick=()=>selectLayer(btn.dataset.sknLayer);
    });
    host.querySelector('[data-skn-action="enable-skin"]')?.addEventListener('click',()=>{
      if(!activeLayer)return;
      if(commit('启用柔性网格',doc=>{
        const target=assertEditableLayer(doc,activeLayer.id);
        if(!target||target.locked)throw Error('图层已锁定。');
        target.skin=initialSkin(doc,target);
      })){
        if(!ctx.mesh)toggleWireframe(true);
      }
    });
    host.querySelector('[data-skn-action="remove-skin"]')?.addEventListener('click',()=>{
      if(!activeLayer)return;
      commit('恢复刚性绑定',doc=>{
        const target=assertEditableLayer(doc,activeLayer.id);
        if(!target||target.locked)throw Error('图层已锁定。');
        delete target.skin;
      });
    });
    const updateGrid=()=>{
      if(!activeLayer?.skin)return;
      const cols=Math.round(Number(host.querySelector('[data-skn-cols]')?.value));
      const rows=Math.round(Number(host.querySelector('[data-skn-rows]')?.value));
      if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<2||cols>16||rows<2||rows>16){
        toast('网格行列数需在 2 到 16 之间。',true);signature='';render();return;
      }
      commit('调整蒙皮网格密度',doc=>{
        const target=assertEditableLayer(doc,activeLayer.id);
        target.skin=resizeSkin(target.skin,cols,rows);
      });
    };
    host.querySelector('[data-skn-cols]')?.addEventListener('change',updateGrid);
    host.querySelector('[data-skn-rows]')?.addEventListener('change',updateGrid);
    host.querySelector('[data-skn-action="brush"]')?.addEventListener('click',()=>toggleWeightBrush(!painting,activeLayer?.id));
    host.querySelector('[data-skn-bone]')?.addEventListener('change',e=>toggleWeightBrush(true,activeLayer?.id,e.target.value));
    host.querySelector('[data-skn-radius]')?.addEventListener('input',e=>setBrushRadius(Number(e.target.value)));
    host.querySelector('[data-skn-action="open-studio"]')?.addEventListener('click',()=>openSkinStudio(activeLayer?.id));
  }

  render();
  return {render};
}
