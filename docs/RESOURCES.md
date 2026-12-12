# Project 资源库

Project 面板管理当前工程里真实存在的图片和源场景。角色、特效、环境继续共用节点、动画和源场景结构。资源库不管理游戏对象的轨迹、目标、碰撞或命中逻辑。

## 0.25 项目资源面板

选中目录后可在该目录新建场景。将节点或根拖入资源区可保存为独立资源。将场景拖回节点树或画布会创建引用实例，拖到时间轴还可指定开始时间。具体手势见[子场景 Clip](TIMING.md)。

| 入口 | 用途 |
| --- | --- |
| 场景 → 查看依赖 | 查找使用的子场景、源动作和贴图。选择子场景结果可进入相应的源时间 |
| 场景或贴图 → 查看引用者 | 搜索场景、节点和动作。方向键选择，回车定位到实例、Clip 起点或图层 |
| 场景或贴图 → 复制资源路径 | 复制项目内路径。无法使用剪贴板时可从选中的路径文本手动复制 |
| 场景 → 重命名 / 移动、复制场景 | `F2` 保留资源 ID，`Ctrl + D` 复制已保存版本并分配新 ID |
| 场景 → 删除场景 | `Delete` 先检查引用和打开的来源标签。删除资源须确认，无法直接撤销 |
| 实例 → 在资源库中定位、重新关联场景 | 查看来源，或只替换选中实例的来源。重新关联可以撤销 |

`dist/project-model.js` 按资源 ID 建立场景依赖和反向引用，并单独记录文档及缓存中的链接。引用列表区分草稿和已保存版本。间接引用显示一条最短路径，每份实际实例和编排片段分别列出。保存时从依赖项向上刷新受影响的场景，关闭标签后引用仍然有效。贴图按相同的图像来源内容匹配，定位时考虑基础贴图、外观目录、图层覆盖和动作换图。

## 场景内素材面板

以下操作和接口针对 `dist/resource-browser.js` 管理的场景内素材。项目资源面板由 `dist/project-ui.js` 和 `dist/project-controller.js` 管理，场景文件的删除和快捷键规则见上表。

在 Project 面板点击「导入」，选择纹理图片、场景文件或参考图。导入到资源库后，再拖到场景视口放置。纹理会创建图片节点，场景会创建引用实例；同一资源可以反复使用。

「全部 / 纹理 / 场景 / 参考图」切换类别，搜索框匹配名称、类型和 ID。右上角切换缩略图网格或列表。选择资源后，详情区显示预览、尺寸或节点数，以及使用位置。点击使用位置可在场景中定位对应节点或外观；源场景内的引用可进入对应源场景查看。

按住 Ctrl（macOS 为 Command）点击可加选或取消一项，Shift 点击选择一段。Ctrl A 只选择当前搜索和分类下显示的资源；切换筛选后，隐藏项会退出选择。未选择时不显示空详情区，把空间留给缩略图。

多选后，详情区显示所选数量，可点「全部放入场景」或拖动选中的任意一项，把整组放入。每次最多放入 40 项，整次放置使用一次撤销。右键已选项会保留整组选中；右键未选项则改为选择该资源。

右键资源可以放入场景、放大预览、定位使用位置、重命名，或移除未使用资源。右键空白区域可以导入资源。存在图层、外观、实例或其他源场景引用的资源不能直接移除；先移除对应引用再操作。移除资源与重命名走工程撤销历史。

批量移除会先检查全部资源。只要一项仍在使用、已失效或只读，整组都保留，菜单显示原因；不会悄悄跳过不能删除的项。全部可移除时，一次操作可整体撤销。

选中一张纹理后，点「重新导入」，选择同尺寸的新图片，可以更新所有使用该纹理的节点和外观。纹理 ID、名称、裁片位置、蒙皮和动画保持原样。尺寸不符会拒绝替换并显示要求的像素尺寸；旧原图和引用场景的缓存图片不允许通过此入口替换。需要改源场景图片时，进入源场景编辑。

纹理双击会放入当前场景。场景双击进入源场景编辑；拖入视口创建实例。参考图可继续只作参考，也可以放入分层场景成为图片节点。资源名字与节点名字独立，重命名资源不会替用户改动已经命名的场景节点。

| 资源库内快捷键 | 操作 |
| --- | --- |
| 方向键 / Home / End | 移动资源选择 |
| Shift + 方向键 / Home / End | 从原始选择点延伸或缩短连续选择 |
| Ctrl / Command + A | 选择当前筛选结果 |
| Enter | 将所选资源一起放入当前分层场景 |
| Space | 放大当前主选资源的静态预览 |
| F2 | 重命名单个所选资源；多选时不执行 |
| Delete / Backspace | 整批移除所选未使用资源；任一仍在使用则全部保留 |
| Shift F10 / 菜单键 | 打开资源右键菜单 |
| Escape | 取消选择或关闭当前操作 |

旧版单图网格工程仍会显示原始设计图与全部参考图。其原始设计图只读，图片放置入口禁用，并提示打开分层场景。参考图仍可添加、重命名和移除。旧「原图与参考」素材入口保留。

## 数据与复用

没有新增一份独立资源数据库。面板直接读取以下工程字段，保存、导入和导出继续沿用现有格式：

| 分类 | 权威数据 | 重命名字段 |
| --- | --- | --- |
| 纹理 | `project.textures[id]` | `texture.name` |
| 源场景 | `project.sceneLibrary[id]` | 资源 `name` 与源场景 `scene.name` |
| 参考图 | `project.references[index]` | `reference.name` |

纹理导入以相同图片内容地址与相同尺寸查找已有本地资源。匹配时返回已有 ID，不重复加入贴图。放置图片直接引用已有纹理 ID；多个图片节点可以拥有各自的变换、层级、蒙皮和动画。换皮继续使用原有整体外观与图层覆盖机制。

场景实例生成的 `instanceOwner` 纹理是渲染缓存，不在纹理分类中作为可修改资源暴露。它们的权威数据仍在源场景中。透明画布承载图层也不作为用户资源显示。

删除检查覆盖普通图层贴图、图层外观覆盖、整体外观、当前场景实例、源场景间的嵌套引用，以及正在编辑的源场景。源场景重命名或移除使用原有 `refreshSceneInstances` 重建并校验缓存；失败时保留原工程。静态缩略图只保存在界面内存，不添加到工程文件。

## 集成接口

`dist/resource-browser.js` 导出 `initResourceBrowser(api)`。模块导入阶段不访问 DOM，只有初始化后才创建界面和缩略图。

```js
const resources = initResourceBrowser({
  container: document.getElementById('resourcePanel'),
  getProject: () => project,
  commit,                         // 既有同步、可撤销、带校验的提交函数
  canEdit,                        // 可选：当前工作区是否允许写入
  onImport: kind => importResource(kind),
  onImportFiles: (files, kind) => importResourceFiles(files, kind), // 可选
  onPlace: (resource, placement) => placeResource(resource, placement),
  onPlaceMany: (resources, placement) => placeResources(resources, placement),
  onReimport: resource => reimportTexture(resource),
  onOpenScene: id => scenes.openSource(id),
  onReveal: usage => revealUsage(usage),
  toast
});

// app.refresh 中调用；同一个工程对象不会重复构建资源列表。
resources.render();

// 场景视口 drop：优先处理工程内部资源，其他拖入文件保留原有流程。
if (resources.handleDrop(event, {x, y, parent})) return;

// 导入完成时可选中新资源。参数均为已有资源的引用。
resources.select({kind: 'texture', id: textureId});
resources.selectMany([{kind: 'texture', id: firstId}, {kind: 'texture', id: secondId}]);
resources.getSelections(); // 全部选中引用；getSelection() 仍返回主选引用。
```

`resource` 为 `{kind: 'texture' | 'scene' | 'reference', id: string}`。参考图 `id` 是现有数组下标的字符串。旧版原始设计图用只读虚拟引用 `{kind:'texture', id:'$asset'}` 显示，不可放置、重命名或删除。

`onPlace` 应使用既有工程提交与图片安装路径：纹理用 `placeTextureResource`，源场景用 `instantiateScene`，参考图先解码尺寸，再 `addTextureResource` 与 `placeTextureResource`。放置完成后聚焦新节点。资源库自身不直接改宿主选中状态，也不绕过图片解码、持久化或撤销路径。

`onPlaceMany` 接收引用数组与同一放置起点，宿主应预加载整组图片，在一个工程副本中处理、校验，并只安装一次，形成一次撤销。没有此回调的旧宿主继续支持单项放置，多选放置入口禁用。`MAX_RESOURCE_PLACEMENT` 当前为 40。

`onReimport` 接收单个纹理引用。宿主负责文件选择、图片解码、工程及修改版本检查和图片缓存更新，再通过 `replaceTextureResource(project, textureId, {src,width,height})` 写入并形成一次撤销。不要先修改图片缓存后再做尺寸校验；用户取消或加载失败时应保留当前图像与工程。

`handleDrop` 同步返回是否接管事件，异步放置交给宿主回调，错误显示为通知。拖动数据仅携带工程身份与资源 ID，不重复塞入图片内容。不同工程的资源需先导入；拖动期间工程已变更时拒绝陈旧操作。

单项拖动继续使用 v1 引用格式，多项使用 v2 引用数组。`encodeResourceDragMany` / `decodeResourceDragMany` 处理批次并兼容 v1；原有单项函数保持原契约。调用方应使用 `handleDrop`，不要把多项数据当成一个资源解析。

使用位置结构：

| `usage.kind` | 定位信息 |
| --- | --- |
| `layer` | `id` 为图层 ID，`nodeId` 为绑定节点 ID |
| `instance` | `id` 与 `nodeId` 为实例根节点 ID |
| `appearance` | `id` 为外观 ID |
| `source` | `sourceId` 为包含该引用的源场景资源 ID，`id` 为其内部实例节点 ID |
| `document` | 原始设计图或正在编辑的源场景，不提供跳转 |

纯数据操作集中在 `dist/resource-model.js`：资源列表、依赖查询、名称修改、未使用资源删除、同尺寸纹理重新导入、贴图复用、图片节点放置和拖动引用解析。`removeUnusedResources(project, refs)` 返回实际移除数量，预检及缓存重建全部成功后才安装修改；参考图按下标降序移除。手动按钮与后续其他控制入口可以复用这些函数。

## 验证范围

`tests/resource-model.test.mjs` 验证图片复用、节点放置、外观引用保护、嵌套源场景删除保护、源场景重命名后的缓存一致性、旧版素材显示、拖动工程身份，以及实际图片解码后的工程重开与运行数据导出。新增覆盖混合批次删除失败时原子保留、参考图下标删除、同尺寸重导入映射保留和多资源拖动边界。

`tests/resource-browser.test.mjs` 对真实控制器监听器验证 Ctrl/Shift 多选、筛选后的全选、右键保留多选、批量放置仅调用一次宿主、未使用资源整体移除、只读切换、重导入入口和拖动期间工程变化保护。静态预览不代表完整动画回放；动画检查继续在场景视口与动画面板进行。
