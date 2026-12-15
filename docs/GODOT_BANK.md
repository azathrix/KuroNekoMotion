# KuroNeko Motion · Godot Bank

Bank v1 打包当前场景及其引用的动作和贴图。Bank v2 打包同一项目的所有已保存场景，以项目资源 ID 区分同名场景和副本。两种格式都支持增量更新，分别存放在独立目录。请保留原工程或者完整项目备份，播放包只带运行所需的片段。

## 整理与恢复

桌面版在「文件 → 导出场景 → Godot Bank」中选择「预览与整理 Bank 对象」，指定已有 Bank 目录。预览会按当前入口和 `previous.json` 追踪依赖，列出对象大小与保留原因。只有无引用且文件名为 SHA-256 的 `.kmo` 对象可移入同目录的 `.kuro-bank-recovery`。入口或依赖损坏时先修复，目录发生变化后要重新预览。选择「恢复 Bank 对象」按批次还原，归档副本保留。

命令行也可以分三步执行，分别用预览返回的 digest 和归档返回的 id 替换末项。

```sh
node scripts/build-bank.mjs --preview motion_bank
node scripts/build-bank.mjs --archive motion_bank DIGEST
node scripts/build-bank.mjs --restore motion_bank ID
```

同机的新版本桌面端与命令行共用目录写锁。提示占用时等当前任务完成后重试。中断后按报告核对位置，重新预览或构建。旧版工具和跨主机网络共享不受这个锁约束。

## 多场景 v2

先保存需要交付的修改。选择「项目内已保存场景」，当前文档对应的资源优先作为入口，未保存的草稿不会打包。`bank.json` 的 `asset` 是项目 ID，目录列出场景的 `id`、`path`、`source`、直接依赖和各自的清单散列。相同内容只写一份。切换标签后重新构建可能更改默认入口。游戏中的固定角色可指定 `asset_id`。

`list_assets()` 返回以项目资源 ID 为键的字典，`select_asset(id)` 立即切换，传空字符串跟随默认入口。`current_asset`、`bank_revision` 和 `scene_revision` 分别表示当前资源、目录版本和场景版本。运行时只装配所选场景及其需要的对象。切换失败保留之前的场景。仅目录或其他场景变化时，原节点、播放进度和外观保持不变。旧对象保留用于回退。

## 首次接入

快速体验可以直接解压本地交付目录的 `KuroNekoMotion-<版本>-GodotBank.zip`，从第 2 步开始。这份工程用的是「SELENE · 分层角色」示例，含 9 个动作。要试改动作，请在编辑器的示例工程里选择同一个角色新建工程。

1. 打开场景，选「文件 → 导出场景 → Godot Bank」，指定范围和「新建工程 ZIP」。网页版直接导出 ZIP。若项目用到了暂不支持的通道，展开导出格式下面的诊断查看具体节点。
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

Godot 检查器中的场景选择会写入节点，动作和外观下拉框用于预览。选动作后暂停在首帧，可拖动时间、播放或重载。点「设为默认」写入 `autoplay_animation`，支持撤销。编辑器预览不派发父子动作事件。`preview_action(id, seconds)` 提供暂停定位，`list_actions()` 返回动作名称、时长与循环设置，`bank_status()` 返回入口版本、资源、动作和回退状态。

`bank.json` 记录格式、版本、场景 ID 和清单的 SHA-256。`objects/<SHA-256>.kmo` 保存清单、布局、各动作、各实例映射的子动作和纹理。清单中的 `layout`、`animations`、`subClips` 和 `textures` 记录各部分的散列。动作以稳定 ID 引用换图纹理和子动作。所有文件的名字由散列决定。相同内容只落盘一份。

写入时先检查既有内容，写好新增对象并回读核对，保留上一份完整入口 `previous.json`，最后在同目录替换 `bank.json`。首次解压时只有当前入口。旧对象留在磁盘上以便回退。迁移时复制整个 `motion_bank`。同一目标一次使用一个写入进程。

默认每 0.5 秒检查入口。插件在切换前校验所有依赖、解析动作、检查节点和解码贴图。同一个 ID 下内容未变的内嵌贴图沿用原纹理。切换时保留仍存在的动作、时间、暂停状态和外观，独立时钟按当前时间重新建立，已发事件不重播。当前动作被移除时从首个动作开始。`hot_reload` 可以关闭自动检查，`reload_bank()` 可手动刷新。播放期间加载失败保留当前画面。冷启动时若有 `previous.json` 则尝试它，`using_fallback` 标记回退。修复来源后重新更新即可。当前插件试用版按入口变化触发，直接编辑对象文件需要手动刷新校验。

## Windows 游戏与同源角色

给 `KuroBankPlayer` 配置 `bank_path` 与 `asset_id` 后再调用 `add_child`。开发中默认检查热更新。固定 PCK 的角色可在入树前设 `hot_reload = false`。首次读取校验目录、布局、纹理和动作。后续实例匹配同一 Bank 路径与场景清单时复用已准备的数据。场景节点、播放时钟、外观和特效仍逐实例创建。缓存使用弱引用，释放最后一个使用者后可回收。调用 `reload_bank()` 会重新读取并校验依赖。

`KuroStage.exe` 默认从同目录的 `KuroStage.pck` 读取 `selene` 和 `chapel` 两个场景。要把开发目录接给已导出的示例，解压对应的双角色 `Project.zip`，运行 `KuroStage.exe -- --bank="D:/KuroStage/motion_bank/bank.json"`，将路径换成实际入口。此模式启用自动检查，需要同一组项目资源 ID。更新外部目录后重载。去掉启动参数再次启动即使用内置内容。其他游戏可在入树前将 `bank_path` 指向绝对路径或 `user://` 下的入口。PCK 内文件随游戏重新导出。

Godot 4.7.2 的 Windows 导出验证会对照内置当前与上一版入口、外部更新、场景切换、暂停时间、手部事件与光环回收，并检查孤立对象未打入游戏。[多角色测量和脚本](PRODUCTION.md)记录了步骤和环境。

## 命令行与复查

安装源码依赖后，可以用导出的独立可编辑场景更新数据目录。文件中的贴图需已内嵌。命令只生成 Bank 数据，插件随试用工程 ZIP 获取。

```sh
node scripts/build-bank.mjs Hero.atelier.json Game/motion_bank
```

对同一百轨样例首次构建写入 6 项，重复构建写入 0 项，复用 6 项。只改一个动作或仅替换一张贴图的像素内容，各新增对应的对象和清单两项。尺寸、裁区等元数据发生变化时会更新布局。已有图片可直接复用。`tests/motion-bank.test.mjs` 核对分块、错误来源、损坏修复、暂停状态、首帧事件与回退。`scripts/check-editor-series.py --bank <输出路径>` 和 `scripts/check-timeline-desktop.cjs` 分别验证浏览器与桌面导出。

## 试用边界

- 保留场景与项目 v2、工程目录 v1。增量针对磁盘对象。导出时仍要遍历依赖并计算散列，热更新时会校验选中场景。旧对象不自动清理。
- Godot 根需为 Node 或 Node2D。支持普通图片键、网格蒙皮、子 Clip、过渡、发射速率和其他特效属性。自由网格、动作遮罩、指定外观和部件覆盖仅支持主场景。详见 [制作与验收](PRODUCTION.md)。
- 启用插件时，导出插件从 `res://motion_bank/` 自动收集当前入口、上一版入口和对应依赖。自定义目录需手动在导出过滤器包含相应 JSON 与 `objects/*.kmo`。PCK 内容随游戏构建更新。移动设备和多进程同时构建仍需单独验证。
