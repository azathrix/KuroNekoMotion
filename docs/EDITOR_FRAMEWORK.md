# v18：内部编辑工具宿主

## 目标与边界

`dist/editor-core.js` 为现有编辑器提供小型内部工具和命令注册、文档上下文保护、会话取消与清理。它不持有第二份项目、不保存第二套撤销记录，也不包含 DOM、停靠布局或渲染器。

文档、项目资源和标签页继续由 `project-model.js`、`project-controller.js` 与应用宿主负责。骨骼、蒙皮、拆层、动画、粒子工具通过同一宿主事务修改工作文档。工具可以保留自己的画笔暂存、局部相机或预览时间；暂存内容在确认时通过宿主提交，取消时丢弃。

本轮不实现资源 Bank、Godot 导入插件、第三方插件市场或通用运行时编译框架。这里的注册机制用于内置模块，不能将它当作不可信插件的安全沙箱。

## 宿主契约

```js
import {createEditorCore} from './editor-core.js';

const editorCore = createEditorCore({
  getContext: () => ({
    documentId: activeDocumentId,
    project,
    revision: state.revision,
    selection: [...state.selectedIds],
    animationId: state.animation,
    time: state.time,
  }),
  commit: (label, mutateDraft) => commit(label, mutateDraft),
  onError: error => toast(error.message, true),
});
```

`getContext` 返回正在编辑的文档。`documentId` 必须是文档的稳定 ID，不能使用可重名的显示名称。`revision` 是有限数值，已提交编辑、撤销和重做都需要更新。`project` 保留当前对象引用，用于发现文档替换，即使替换前后修订号相同。

`selection` 应为可结构化克隆的选择数据，通常是节点 ID 数组。核心复制选择数据，但不复制或冻结整个项目。工具必须把捕获的 `project` 当作只读输入，写入只能发生在事务提供的草稿上。

宿主 `commit` 必须同步完成以下动作：创建可修改草稿、调用一次 `mutateDraft`、进行完整文档校验、成功后安装草稿并记入现有撤销历史。成功返回 `true`，拒绝返回 `false`；发生异常不得发布部分草稿。

核心不另造 undo，也不替代宿主只读锁、保存锁或完整项目校验。宿主的拒绝会原样返回 `false`。

## 注册一个工具

```js
editorCore.registerTool({
  id: 'skin.weights',
  title: '蒙皮权重',
  description: '编辑网格对骨骼的影响权重',
  icon: 'brush',
  group: 'skin',
  canRun: (context, args) => hasEditableMesh(context.project, args?.layerId),
  disabledReason: '请选择一个可编辑的网格图层',
  run(session, args) {
    const context = session.capture();
    const host = openWeightPanel({
      project: context.project,
      layerId: args?.layerId,
      commit: (label, mutate) => session.commit(label, mutate),
    });
    session.onDispose(() => host.dispose());
  },
});
```

示例中的 `openWeightPanel` 表示宿主对现有专业编辑界面的适配，不是核心新增的 UI API。

`canRun(context, args)` 和 `disabledReason(context, args)` 必须同步求值。`disabledReason` 也可以直接使用字符串。没有 `canRun` 的工具默认可用。只读预览工具可以设置 `readOnly: true`，该会话的提交与命令执行都会被拒绝。

`registerTool` 返回注销函数；注销时同步取消这个工具当前打开的会话。重复 ID 会报错。`listTools(args)` 返回工具元数据及 `enabled / reason`，可以用于工具面板、菜单与按钮状态；调用它不会打开工具。

`runTool(id, args)` 同步返回工具会话；启动失败返回 `false`。即使 `run` 是异步函数，返回的仍然是会话，可以立即监听 `signal` 或调用 `dispose`。`session.ready` 表示工具启动完成，启动失败时解析为 `false`。工具启动可以返回一个清理函数，等价于注册 `session.onDispose`。

工具不会因为 `run` 返回就自动结束；弹窗通常在启动函数返回后继续存在。

## 上下文与异步写回

每个会话绑定三个值：

| 值 | 防止的问题 |
| --- | --- |
| `documentId` | 把角色 A 的结果写进另一个预设标签页 |
| `project` 对象引用 | 文档重新载入、替换后仍使用旧对象 |
| `revision` | 计算期间文档已经修改，旧结果覆盖新修改 |

这三个值必须同时匹配。选择、播放时间、当前动作等视图状态不会单独取消会话，但会被捕获，供一个具体操作明确使用。

```js
async function prepareWeights(session) {
  const captured = session.capture();
  const result = await calculateWeights(captured.project, {
    signal: session.signal,
  });
  return session.commit('生成权重', draft => {
    applyWeights(draft, result);
  }, captured);
}
```

关键点是把计算开始时的 `captured` 传给最终提交。`signal` 让支持取消的任务尽早停止，提交前的身份校验负责最终正确性，即使某个任务无法真正中止，也不能写回过期结果。

会话自己的提交成功后，会话自动绑定新的项目引用与修订号，因此可进行下一笔独立操作。先前取得的显式 `captured` 不会被更新；旧异步任务无法借此覆盖新结果。

`session.capture()` 会在相同文档修订下获取当前选择、动作和时间；已经过期的会话不能通过再次捕获自行切换到新文档。

## 提交与注册命令

直接提交与注册命令共用同一个宿主入口：

```js
editorCore.registerCommand({
  id: 'node.rename',
  label: '重命名节点',
  validate: (args, context) => {
    if (!args.name?.trim()) return '节点名称不能为空';
    if (!context.project.bones.some(node => node.id === args.nodeId)) {
      return '节点不存在';
    }
    return true;
  },
  apply: (draft, args) => {
    draft.bones.find(node => node.id === args.nodeId).name = args.name.trim();
  },
});

session.execute('node.rename', {nodeId: 'root', name: '角色'});
```

`validate(args, context)` 返回 `false`、非空错误字符串或非空错误数组时拒绝；返回 `true` 或 `undefined` 时通过。`apply(draft, args, context)` 只能同步修改草稿。`label` 可以是字符串或 `(args, context) => string`。

参数校验在调用宿主之前进行。一个成功的命令只产生一次宿主事务；同一批变更应在一个 `apply` 内完成。宿主仍须校验完整输出，防止命令参数有效但最终文档无效。

`session.commit(label, mutate, captured?)` 中的 `mutate` 可以读取第二个参数，即用于这次提交的上下文。返回 `false` 表示取消；返回 Promise 会被拒绝。异步计算必须先完成，再同步提交其结果。

对于没有专用工具界面的菜单操作，可使用：

```js
const captured = editorCore.capture();
editorCore.execute('node.rename', args, captured);
```

`editorCore.commit` 和 `editorCore.execute` 也使用同一个提交与校验路径。省略捕获参数表示立即使用当前上下文；有异步间隔时应显式捕获。嵌套提交会被拒绝，避免一个操作创建交错历史。

## 会话结束与宿主接入位置

| 宿主事件 | 调用 |
| --- | --- |
| 文档变更、撤销、重做、标签页切换完成 | `editorCore.syncContext()` |
| 替换工具或关闭专业工具对话框 | `editorCore.disposeSessions(reason)`，或关闭具体会话 |
| 销毁应用宿主 | `editorCore.dispose()` |

`syncContext` 立即取消绑定上下文已失效的会话。在会话自身的同步提交期间，宿主内部刷新不会误取消正在提交的会话；其他旧会话正常失效。

`session.onDispose(cleanup)` 返回取消这条清理注册的函数。结束时先发出 `AbortSignal`，再按注册的逆序执行清理。某条清理失败不会阻止其他清理执行；错误通过 `onError` 报告。

`session.dispose(reason)` 幂等，立即设置取消状态并执行已注册的同步清理，返回的 Promise 等待异步启动及清理收尾。如果异步启动在关闭后才返回清理函数，这个清理也会立即执行。任务必须响应取消或最终自行结束，宿主不能强行终止任意 JavaScript Promise。

关闭时清理本次工具拥有的 DOM、订阅、定时器、Worker 和预览资源。清理函数应绑定本次面板实例，避免用无条件的全局 `closeDialog()` 误关闭后来打开的新工具。

工具切换时可以先调用 `disposeSessions('tool-replaced')`，再打开新工具；同步清理已经执行，不必等待旧后台计算结束。旧计算仍受到捕获校验保护。

## 现有功能接入注意事项

- 蒙皮、快速绑定和动作生成已有 `commit(label, fn)` 回调，可替换为会话提交，继续复用现有宿主历史。
- 拆层、补绘可能先解码图片再安装结果。解码前捕获上下文，安装前校验；在统一提交完成之前保留原有载入防护，不能仅依赖对话框仍然存在。
- 工具切换与草稿取消不应自动修改预设。专业工具自己的草稿历史属于工具内部，最终确认提交才进入文档历史。
- 工具 UI 可以分别打开或组合，但操作的数据仍属于同一文档。新增工具不应另外创建全局项目、资源保存或撤销系统。
- 新节点属性、可动画通道和渲染能力属于另外的注册或数据契约。本模块不宣称已经提供节点类型、通用属性动画或 Godot 运行时支持。

## 验证

```sh
node --check dist/editor-core.js
node --test tests/editor-core-v18.test.mjs
```

测试覆盖跨文档、项目替换、修订失效、旧异步结果、会话自身提交时的刷新重入、兄弟工具失效、原有 undo、只读工具、异步草稿拒绝、嵌套提交、注销、异常启动和异步清理。

## 属性轨道的文档集成

属性动画模块使用 `animation.propertyTracks[nodeId][propertyId]` 保存标量关键帧，每个关键帧为 `{time, value, easing?, curve?}`。属性描述来自 `property-registry.js`，采样来自 `property-animation.js`；工具宿主不重新解释这些数据。

`property-timing.js` 将这些轨道接入预设复制、分支保存、实例化、多动作绑定、嵌套引用、源更新、解除引用和区间变速。分支操作重映射或移除节点 ID；源实例的属性轨道属于派生缓存，参与只读缓存校验，但不进入父文档的作者修改签名。

区间变速和嵌套动作截断使用 `sliceEasing` 拆分原曲线，不按帧烘焙成折线。发射速率轨道还需保留曲线积分，因此不能用一段提前的微小斜坡代替瞬间重置。

当前严格递增时间、单值关键帧的数据格式，无法精确表达内部重复接缝处的“连续变化到末值，再瞬间跳回不同首值”。这类重复操作会在修改目标预设前拒绝，并提示对齐首尾值或将末段设为阶梯插值。连续循环、阶梯重置、单次播放与动作截断可以正常使用。关键帧容量超限也会在插入节点之前拒绝。

相关验证：

```sh
node --test tests/property-integration-v18.test.mjs
```
