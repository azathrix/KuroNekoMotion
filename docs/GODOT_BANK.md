# KuroNeko Motion 0.38.0 · Godot Bank 试用

Bank v1 把**当前场景**和它引用的动作、贴图打成可增量更新的播放数据。请保留原工程或者完整项目备份。重新编辑子场景需要源定义，播放数据只带运行所需的片段。

## 首次接入

快速体验可以直接解压本地交付目录的 `KuroNekoMotion-0.38.0-GodotBank.zip`，从第 2 步开始。这份工程用的是「SELENE · 分层角色」示例，含 9 个动作。要试改动作，请在编辑器的示例工程里选择同一个角色新建工程。

1. 打开场景，选「文件 → 导出场景 → Godot Bank 试用 → 新建试用工程 ZIP」。网页版直接导出 ZIP。若项目用到了暂不支持的通道，展开导出格式下面的诊断查看具体节点。
2. 解压整个 ZIP，用 Godot 4.7 打开 `project.godot`。运行 `preview.tscn`，默认播放第一个动作。验证环境是 Windows 上的 Godot 4.7.1 Mono。
3. 接入已有项目时，将 `addons/kuro_motion` 和 `motion_bank` 复制到项目根目录，在项目设置的插件页启用 KuroNeko Motion Bank。添加 `KuroBankPlayer` 节点，用 `bank_path` 选择入口。普通播放器可与这个节点共存。
4. 编辑同一来源并保存子场景，切回需要导出的父场景。在桌面版的同一窗口选择「增量更新已有 Bank」，选中解压目录下的 `motion_bank/bank.json`。底栏显示写入和复用的对象数量。场景 ID 不同时会拒绝更新。

在游戏脚本里可以使用 `play_animation`、`set_appearance`、`animation_event` 和 `child_event`。`bank_loaded(revision, fallback)` 表示已经切换成功，`bank_rejected(message)` 表示本次更新校验失败。示例代码里的动作名需要换成自己的动作 ID。

```gdscript
@onready var actor = $KuroBankPlayer

func _ready() -> void:
    actor.child_event.connect(func(label, action_id, seconds, path):
        print(label, action_id, seconds, path)
    )
    actor.play_animation("idle")
```

## 更新和回退

`bank.json` 记录格式、版本、场景 ID 和清单的 SHA-256。`objects/<SHA-256>.kmo` 保存清单、布局、各动作、各实例映射的子动作和纹理。清单中的 `layout`、`animations`、`subClips` 和 `textures` 记录各部分的散列。动作以稳定 ID 引用换图纹理和子动作。所有文件的名字由散列决定。相同内容只落盘一份。

写入时先检查既有内容，写好新增对象并回读核对，保留上一份完整入口 `previous.json`，最后在同目录替换 `bank.json`。首次解压时只有当前入口。旧对象留在磁盘上以便回退。迁移时复制整个 `motion_bank`。同一目标一次使用一个写入进程。

默认每 0.5 秒检查入口。插件在切换前校验所有依赖、解析动作、检查节点和解码贴图。同一个 ID 下内容未变的内嵌贴图沿用原纹理。切换时保留仍存在的动作、时间、暂停状态和外观，独立时钟按当前时间重新建立，已发事件不重播。当前动作被移除时从首个动作开始。`hot_reload` 可以关闭自动检查，`reload_bank()` 可手动刷新。播放期间加载失败保留当前画面。冷启动时若有 `previous.json` 则尝试它，`using_fallback` 标记回退。修复来源后重新更新即可。当前插件试用版按入口变化触发，直接编辑对象文件需要手动刷新校验。

## 命令行与复查

安装源码依赖后，可以用导出的独立可编辑场景更新数据目录。文件中的贴图需已内嵌。命令只生成 Bank 数据，插件随试用工程 ZIP 获取。

```sh
node scripts/build-bank.mjs Hero.atelier.json Game/motion_bank
```

对同一百轨样例首次构建写入 6 项，重复构建写入 0 项，复用 6 项。只改一个动作或仅替换一张贴图的像素内容，各新增对应的对象和清单两项。尺寸、裁区等元数据发生变化时会更新布局。已有图片可直接复用。`tests/motion-bank.test.mjs` 核对分块、错误来源、损坏修复、暂停状态、首帧事件与回退。`scripts/check-editor-series.py --bank <输出路径>` 和 `scripts/check-timeline-desktop.cjs` 分别验证浏览器与桌面导出。

## 试用边界

- 保留场景与项目 v2、工程目录 v1。Bank v1 是单场景本地试用格式。增量针对磁盘对象。导出时仍要遍历依赖并计算散列，热更新时仍要校验和装配整个场景。当前没有多 Bank 共享缓存和旧对象自动清理。
- Godot 根需为 Node 或 Node2D。支持普通图片键、网格蒙皮、子 Clip、基础姿势过渡和 15 条特效属性。Spine 索引网格、动态发射速率、动作遮罩、指定外观和部件覆盖仍受限。更详细的参数及信号见 `GODOT_RUNTIME.md`。
- 已验证 Godot 编辑器初始化和本地运行。游戏打包时需要在导出过滤器包含 `*.kmo` 和 Bank 的 JSON，另行验证发布目标上的读取与更新。当前未验证移动设备、导出后的 PCK 和多进程同时构建。
