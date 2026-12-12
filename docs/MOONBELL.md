# 月铃 · 枫庭连舞

在桌面启动页选择「月铃 · 连击示例」，或在编辑器中选择「文件 → 打开示例与原画工具… → 月铃 · 枫庭连舞」。在干净的浏览器中首次打开会创建示例项目。已有工作区优先恢复。已有项目内打开示例会添加资源和标签。

按空格播放完整演示，按 `Shift + F` 专注画布，按 `Esc` 返回。第一次打开按 30 fps 步进并展开阶段栏。点击「挽月」跳到第 60 帧，使用前后帧按钮观察起势与接触。拖动时间尺只预览。点选「澪 · 巡夜人 → 步法与腾空」可查看重心位移的关键帧，展开「动作原画」可查看单张画格。修改动作时用录制或 `K` 写入关键帧，随后按 `Ctrl + S` 保存。

![在编辑器中点击「挽月」检查出手、弧光和灯灵的接触帧](preview/moonbell-editor.webp)

## 调整动作

画布为 1600 × 900。24 张全身画格用阶跃透明度切换，另有 12 张迎风红绸和 4 张灯灵画格。每一帧只显示一个角色姿势。替换姿势时同时调整前后两张画格的透明度键，缩放和位移优先在父节点上改。角色用整身画格表现透视和重心变化，细调四肢需要替换对应原画。SELENE 示例保留可单独编辑的骨骼和换装。

| 时间轴 | 用途 | 命中帧，从 0 开始 |
| --- | --- | --- |
| `showcase` | 4.8 秒的完整构图、环境、连击、受击和恢复 | 49、60、86，88 帧落地 |
| `idle` | 澪的呼吸、眨眼、掌心星与红绸，灯灵漂浮和庭院循环 | 无 |
| `combo` | 带收招的三段连击 | 13、24、50，52 帧落地 |
| `attack_01` | 踏步推掌，水色光弧前送 | 13 |
| `attack_02` | 俯身转体，弧光自下而上挑起灯灵 | 14 |
| `attack_03` | 腾空转身，结印俯冲，落地缓冲、后跃 | 23，25 帧落地 |
| `hit_01`、`hit_02`、`hit_03` | 惊退、浮空、破印及相应接触光 | 第 0 帧开始 |

三次命中分别使用 `hit_01`、`hit_02`、`hit_03`。命中前发出 `cast_01` 至 `cast_03`，最后落地发出 `land`。移动事件不会自动移动光效和画格，改变接触时间时请同时校对相关轨道。时间轴中的阶段标签只负责跳转。

![月铃在 Godot 中的连击](preview/moonbell.webp)

## 选择导出方式

| 导出菜单 | 解压或导入后的内容 |
| --- | --- |
| 月铃 · Godot 交互示例 | 4 个独立播放器、`duel.tscn` 和带快捷键、镜头、音效的 `demo.tscn`。按 `F5` 自动演示 |
| Godot 运行包 | `asset.motion.json` 和通用播放场景，直接预览 `showcase` 和其他 8 条时间轴 |
| 可编辑场景 | 一份包含全部图像和时间轴的 `.atelier.json` |
| 文件 → 下载完整项目备份 | 包含目录、资源及打开标签的 `.atelier-project.json` |

交互示例按分支导出。庭院只读取 `idle`。澪读取 `idle`、三个 `attack_0x` 和 `combo`。灯灵读取 `idle` 与三条 `hit_0x`，接触光读取三条 `hit_0x`。把新增图层放到对应分支，并保留命中挂点 `target`。`showcase`、`combo` 和各单招是独立动作，分别保存自己的关键帧。要在游戏中看到连击的修改，请编辑 `combo`。将 `duel.tscn` 拖入游戏后，可用 `play_action("combo")` 调用。[Godot 接入示例](../examples/moonbell/README.md)包含信号、快捷键和文件清单。

## 从源码生成和验证

`art/moonbell/` 保存生成的原创角色、灯灵和场景原图。编辑器直接读取 `dist/assets/moonbell/` 的图集和工程。若要修改原图，使用安装 Pillow、NumPy 的 Python 运行 `python scripts/moonbell/cels.py`，校对 `release/moonbell-art/` 里的裁切图和 `score.mjs` 里的锚点。只改动作、特效或 Godot 脚本可跳过此步。

在仓库根目录执行 `npm ci` 和 `node scripts/moonbell/build.mjs`。脚本会重新绘制法阵、绸带和光弧，生成内置项目、`release/Moonbell.atelier.json`、`release/Moonbell.atelier-project.json`，并同步 `examples/moonbell/` 下的资源和编辑器的交互导出模板。重新生成会覆盖这些构建产物。自己编辑的文件应保存在其他位置。

也可以执行 `node scripts/moonbell/build.mjs "我的月铃.atelier.json" "release/my-duel"`，把自包含的可编辑场景转换成独立 Godot 项目。

设置 `GODOT_BIN` 为 Godot 4.7 可执行文件路径后运行 `node --test tests/moonbell.test.mjs`，检查画格切换、碰撞点光效、导出一致性、暂停、打断和事件次数。启动 `npm run dev` 后，可用装有 Playwright 的 Python 运行 `python scripts/moonbell/check.py --channel msedge`，验证两个导出包、编辑、撤销、保存和重载。

使用 Godot Movie Maker 录制时，把 `scripts/moonbell/reel.gd` 的绝对路径传给 `--script`，同时传入 `--path examples/moonbell --write-movie <输出文件.avi> --fixed-fps 60 -- --clean`。该脚本只按顺序触发示例本身的按键操作。
