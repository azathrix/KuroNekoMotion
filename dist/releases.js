// Newest first. Run `npm run version:sync` after editing the current entry.
export const releases=[
  {version:'0.31.0',kind:'feature',title:'场景封面与实例逐项还原',changes:[
    '资源库选中场景按空格或右键「预览与封面」。选择已保存的动作，播放或拖动到指定时间，设为封面。',
    '实例检查器按轴列出初始变换和外观覆盖。单独还原时保留放置位置、其他通道、动画键和 Clip。'
  ],compatibility:'工程格式不变。封面动作和时间存入工作区。源场景更新后重新采样，动作已删除时使用首个动作。'},
  {version:'0.30.0',kind:'feature',title:'时间轴分组、跨屏选键与曲线编辑',changes:[
    '时间轴按场景层级排列。可折叠分组、筛选「仅有键」、固定常用轨道。每个场景独立记住这些设置。',
    '拖动空白处可跨屏框选。Shift 拖标尺后按 Ctrl A，选中范围内可编辑的变换键和图片键。工具栏显示实际轨数和键数。',
    '选中关键帧后点「移帧」或右键输入正负帧数。碰撞和越界会取消整批操作，成功时可一次撤销。',
    '切换关键帧和曲线视图时保留选键、预览选区和滚动位置。横拖整组改时，纵拖只修改抓住的曲线值。',
    '定位隐藏的子场景片段后可返回原筛选。编辑或删除相邻的亚帧键时优先匹配准确时间。',
    '修复在工程管理页调整窗口后，重新打开工程时底部动画面板可能过矮的问题。'
  ],compatibility:'旧工程无需迁移。场景和项目格式仍为 2，目录工程格式仍为 1。轨道显示设置存入工程工作区。图片键保持离散，混选时不可批量修改插值。Godot 运行包的支持范围沿用上一版。'},
  {version:'0.29.0',kind:'feature',title:'整身动画工坊 · 选段复查与本地任务取回',changes:[
    '本机 H3 任务提交后自动查询结果。可随时停止等待，切换素材后仍可在生成记录中手动取回。',
    '检查整段可查找空帧和触边帧，选择检查结果即可跳到对应原片帧。',
    '支持按原片帧号排除单帧和区间。播放、入轨和导出使用同一组画面，接触事件跟随保留的帧重新编号。'
  ],compatibility:'旧工程无需迁移。序列清单增加原片帧号列表 sourceFrames，读取跳帧选段时请按列表对应原片。'},
  {version:'0.28.0',kind:'feature',title:'整身动画工坊',changes:[
    '桌面版工具菜单加入整身动画工坊。可从透明原画、已有 PNG 序列或本机 ComfyUI 的 H3 动作开始。',
    '可选用本机 Codex CLI 编写分镜，或经单次确认将生成任务交给 GRSai 和 EVA。凭据用系统加密保存在本机。',
    '支持逐帧检查、色键、脚底定位、接触事件和裁段。可新建角色、追加动作或导出 PNG 序列与清单。'
  ],compatibility:'旧工程无需迁移。在线生成需单独配置服务，远端视频解码依赖 FFmpeg 和 ffprobe。带图片轨的工程仍不支持直接导出 Godot 运行包。'},
  {version:'0.27.0',kind:'feature',title:'图片关键帧、序列帧导入与桌面 MCP',changes:[
    '可直接给 Node2D 添加图片附件。普通图片支持在关键帧切换贴图、裁区、尺寸和偏移。',
    '支持批量导入序列帧。时间轴显示图片缩略图，方便核对帧序和换图时机。',
    '桌面版可从工具菜单开启本机 MCP。支持读取姿势、预览区间、截取帧图，编辑曲线、权重和网格形变，并把多次修改合并为一次撤销。',
    '工程管理、窗口标题和帮助菜单现在只显示三段数字版本号。'
  ],compatibility:'旧工程无需迁移。图片关键帧适用于普通图片节点，不支持蒙皮网格和 Spine 表面。含图片轨道的场景可保存和备份，暂不支持导出 Godot 运行包。'},
  {version:'0.26.0',kind:'feature',title:'文件夹工程与编辑工作区',changes:[
    'Windows 版先新建或打开工程。新建时填写工程名、浏览并确认路径，八个示例都可以作为新工程的初始内容。',
    '场景、骨架、网格、动作、外观和贴图分别写入工程目录。右键资源、标签或动作可定位文件并复制路径。',
    '旧版场景 JSON 可直接拖进当前工程。桌面版把完整备份导入独立子目录，保留场景引用、标签和草稿。',
    '新增 Spine 3.6 文件夹导入。密集时间轴按可见区域绘制关键帧，修改单个动作时单独保存对应的动画文件。',
    '检查器显示当前帧及过渡、叠加后的变换。修改已有关键帧的旋转会保留其他通道的原始精度。',
    '菜单按用途分组，支持二级菜单和键盘导航。导出时可选择动作、时间和帧率，核对尺寸与兼容性。',
    '工程管理和帮助菜单可查看版本号和历次改动。'
  ],compatibility:'场景和备份沿用格式 2，project.kuro 使用格式 1。桌面版的最近项目只列出磁盘工程，旧版应用内的项目可用原版导出备份再导入。网页版仍使用浏览器存储。索引网格暂不支持导出 Godot 运行包。'},
  {version:'0.25.1',kind:'fix',title:'工作区焦点与动效修复',changes:[
    '修复连续切换场景丢失焦点、选中线中断和其他停靠区重复播放动效的问题。',
    '切回场景恢复节点树的折叠和滚动位置。保存后可以继续输入，取消拖动后保留原选择。'
  ]},
  {version:'0.25.0',kind:'feature',title:'资源依赖与子场景片段编辑',changes:[
    '查看场景依赖和引用者，移动、复制和重新关联资源时保留引用。',
    '可将场景拖入时间轴，裁剪、复制和变速子场景片段。编辑器更名为 KuroNeko Motion。'
  ]},
  {version:'0.24.0',kind:'feature',title:'播放时钟与特效生命周期',changes:[
    '子场景可同步或独立播放。修复中断和重播时的事件归属，让粒子自然消退，拖尾跟随混合后的挂点。'
  ]},
  {version:'0.23.0',kind:'feature',title:'动作过渡与叠加',changes:[
    '支持动作交叉淡化、遮罩和加法叠加。只混合已记录的属性，保留未参与混合的部位。'
  ]},
  {version:'0.22.0',kind:'feature',title:'子场景 Clip 轨道',changes:[
    '在父动作中引用子场景动作，设置起点、偏移、时长和倍速。保存源动作后更新引用实例。'
  ]},
  {version:'0.21.0',kind:'feature',title:'可停靠的制作工具',changes:[
    '骨架、蒙皮、拆层、粒子和动画工具可停靠或浮动。按文档保留工具状态，统一取消和撤销操作。'
  ]},
  {version:'0.20.0',kind:'feature',title:'节点与场景复用',changes:[
    '统一根节点和子节点操作，支持转换节点类型、拖出分支创建场景和拖回场景生成关联实例。'
  ]},
  {version:'0.19.0',kind:'feature',title:'场景草稿与统一变换',changes:[
    '新建场景可以先编辑再保存。统一变换手柄和数值拖动，区分预览、基础值编辑和关键帧录制。'
  ]},
  {version:'0.18.0',kind:'feature',title:'工具框架与属性动画',changes:[
    '加入工具窗口、属性关键帧和曲线编辑，可随时间调整粒子发射和拖尾参数。'
  ]}
];

export const currentRelease=releases[0];
export const versionLabel=currentRelease.version;

export function releaseHistoryHTML(escape){
  return `<div class="release-history">${releases.map(({version,title,changes,compatibility},index)=>`
    <details ${index===0?'open':''}>
      <summary><strong>${escape(version)}</strong><span>·</span>${escape(title)}</summary>
      <ul>${changes.map(change=>`<li>${escape(change)}</li>`).join('')}</ul>
      ${compatibility?`<p>${escape(compatibility)}</p>`:''}
    </details>`).join('')}</div>`;
}
