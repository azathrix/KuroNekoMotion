<h1 align="center">
  <img src="docs/preview/logo.png" alt="KuroNeko Motion" width="420">
</h1>

<p align="center"><strong>KuroNeko Motion</strong> · くろねこモーション · 黑猫动画编辑器</p>
<p align="center">用场景、骨骼和关键帧制作可复用的 2D 角色动画与特效</p>
<p align="center">A lightweight 2D skeletal animation and VFX editor for Web and Windows.</p>

<p align="center">
  <a href="docs/USER_GUIDE.md">使用指南</a> ·
  <a href="docs/PREVIEW.md">验收范围</a> ·
  <a href="docs/TIMING.md">时间轴</a> ·
  <a href="docs/GODOT_RUNTIME.md">Godot 播放器</a> ·
  <a href="CONTRIBUTING.md">参与开发</a>
</p>

**0.81.28** · 支持独立属性曲线、双骨骼 IK、自由网格与变形键、换装、动作合成和透明序列导出。查看[制作步骤](docs/PRODUCTION.md)、[各版本改动](CHANGELOG.md)、[验收范围](docs/PREVIEW.md)、[版本规则](docs/VERSIONING.md)和[开发路线](docs/ROADMAP.md)。

[Godot Bank](docs/GODOT_BANK.md)支持单场景与项目导出、编辑器检查器预览、增量更新和损坏回退。可用 `node scripts/check-bank-game.mjs` 构建并运行 Windows 双角色示例。

[时间轴](docs/TIMING.md)支持层级折叠、固定常用轨、跨屏框选和整批移帧。选中一拍的关键帧，切到曲线继续编辑。也可在[姿势库和播放诊断](docs/EDITOR_031_038.md)里镜像选中的分支、查看父子动作的事件来源。

桌面版[整身动画工坊](docs/CEL_WORKSHOP.md)支持自动取回本机 H3 任务、整段检查、排除坏帧和动作入轨。可给 Node2D 添加图片附件，在时间轴上记录[图片关键帧与序列帧](docs/IMAGE_KEYS.md)。桌面版可从工具菜单开启[本机 MCP](docs/MCP_TOOLS.md)，实时编辑当前动作。

## 风铃 · 云上引风

![《风铃》Godot 实机录制，澪的原画、骨架与变形网格同步播放](docs/preview/windbell.webp)

在启动页选择「示例工程 → 风铃 · 云上引风」创建工程，按空格观看澪托铃、踏步推掌、腾空和落地。点时间轴的「腾空」，打开画布右上角的骨骼与网格，查看 31 根骨骼如何带动 15 个蒙皮网格。[拆层图、编辑方法与时间轴](docs/WINDBELL.md)

用 Godot 4.7 导入 [`examples/windbell/project.godot`](examples/windbell/project.godot) 后按 `F5`。`B` 显示骨架，`M` 显示网格，`S` 慢放。可以单独把 `mio.tscn` 放进游戏场景，用 `play_animation("strike")` 播放推掌。[查看接入代码和导出说明](examples/windbell/README.md)

## 月铃 · 枫庭连舞

![《月铃》Godot 实机录制，澪在月下枫庭完成三段连击](docs/preview/moonbell.webp)

用 Godot 4.7 导入 [`examples/moonbell/project.godot`](examples/moonbell/project.godot)，按 `F5`。按 `1`、`2`、`3` 看单招，空格连击，`S` 慢放。将 `duel.tscn` 放进自己的场景后，调用 `play_action("combo")`，用 `contact` 信号获取招式序号和世界坐标。[查看接入代码和导出说明](examples/moonbell/README.md)。

编辑器里可以逐帧调整澪的姿势、步法、绸带、弧光和灯灵反应。[查看时间轴和重新生成方法](docs/MOONBELL.md)。

## 运行

用 Node.js 在仓库根目录运行以下命令，然后打开 [本地编辑器](http://127.0.0.1:3000/)。网页端直接使用 `dist/` 下的静态文件，无需构建、登录或配置模型服务。

```sh
npm run dev
```

Windows x64 便携版启动后选「新建工程」，填名称，在「工程路径」旁点「浏览…」选择上级目录。确认完整路径后点「创建并打开」。也可从「示例工程」选择模板，再指定名称和路径。打开已有工程请选 `project.kuro`。进入工程后，拖入旧场景 JSON、图片或 [Spine 3.6 文件夹](docs/SPINE_IMPORT.md) 即可导入。

![KuroNeko Motion 中的角色骨架、画布和关键帧时间轴](docs/preview/editor.png)

<details>
<summary>查看 13 秒操作演示 · 从新项目到放置第一张图片</summary>

把图片拖入资源库，直接将「待保存」缩略图拖到画布。按 `Ctrl S` 保存场景后，其他场景也能使用这张贴图。

![新建项目、拖入黑猫图片、放置并保存](docs/preview/drag.gif)

</details>

## 试做一个可复用的特效

1. 在资源库选择「新建 → 新建场景」，使用 `Node2D` 根，命名为「流光」。把图片拖到画布或父节点上。
2. 选中图片，按 `K` 记录起始姿势。开启「录制」，拖动时间尺，再用 `W` 移动图片。结束录制，按空格预览，按 `Ctrl S` 保存。
3. 新建「夜景」。将资源库的「流光」拖到「夜景」的画布上两次，分别调整摆放位置。双击资源打开「流光」，修改后保存，查看两个实例的更新。
4. 在「项目 → 导出完整项目备份」中保存整个项目。也可在「导出」中选择当前场景、透明 PNG、序列帧或兼容的 Godot 运行包。

## 功能与边界

| 工作 | 当前支持 |
| --- | --- |
| [场景与资源](docs/RESOURCES.md) | 节点分支保存为场景、链接实例、多标签编辑、路径搜索、移动目录和查找引用 |
| [角色制作](docs/SKINNING.md) | 图片拆层、骨骼、网格权重、挂点、外观切换 |
| [动画](docs/TIMING.md) | 时间轴、曲线、叠影、子场景 Clip、变速、同步或独立播放与过渡预览 |
| [视觉特效](docs/PARTICLES.md) | 粒子、拖尾、属性关键帧和时间事件 |
| [导出](docs/GODOT_RUNTIME.md) | 可编辑场景、图片、序列帧、图层素材包，以及受支持的 Godot 播放数据 |

Godot 4.7 运行包支持普通图片键、子场景 Clip、实例事件、粒子与拖尾的 15 条属性通道。动态发射速率、索引网格、按动作指定外观、遮罩和部件覆盖仍受限。游戏逻辑由宿主项目负责。见[分版操作与验证](docs/EDITOR_031_038.md)。

在「文件 → 导出场景 → Godot Bank」生成带插件的工程。桌面版可选择同一来源和范围的 `motion_bank/bank.json` 更新已解压的工程。[Bank 使用和回退](docs/GODOT_BANK.md) · [后续优先级](docs/ROADMAP.md)

桌面工程按场景、动作和贴图等资源分别保存。迁移时可复制整个目录，包含 `.kuro/` 中的草稿。网页版保存在当前浏览器的 IndexedDB，跨环境使用完整项目备份。`Ctrl S` 会更新使用该场景的实例。可选的 [AI 工具](docs/AI.md)在发起请求时会把相应输入发往你配置的服务。

## 从源码构建

完整开发环境需要 Node.js 22.12 及以上版本，建议用 Node.js 24。原生播放器测试需安装 Godot 4.7 并配置 `GODOT_BIN`。浏览器拖放、键盘焦点和工作区动效测试见[参与开发](CONTRIBUTING.md)。

```sh
npm ci
npm run check
npm test
```

在 Windows 上运行 `npm run desktop:dev` 调试桌面版，`npm run desktop:build` 生成便携版。`npm run package:source` 使用 Python 3.9 以上版本打包源码。详见[打包说明](docs/APP_PACKAGING.md)。

工程格式、存储标识和部分历史文档沿用旧名 Atelier Motion。`runtime/godot/` 是播放器源码，`dist/runtime/godot/` 是随编辑器分发的副本。[Godot 调用示例](examples/game-consumer-v15/README.md)供了解播放接口。

## 许可证

项目代码采用 [MIT 许可证](LICENSE)。示例美术、品牌标识和第三方组件的说明见[许可与素材清单](docs/LICENSING.md)。
