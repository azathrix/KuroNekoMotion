# KuroNeko Motion Bank · Godot 4.7

用 Godot 4.7 打开解压后的 `project.godot`，运行 `preview.tscn`。接入自己的项目时，复制 `addons/kuro_motion` 和 `motion_bank`，在项目设置启用 KuroNeko Motion Bank，添加 `KuroBankPlayer` 节点。`bank_path` 指向 `res://motion_bank/bank.json`。主动作使用 `play_animation(id)`，子事件通过 `child_event` 取得实例路径。

在黑猫桌面编辑器修改同一场景或项目，选「导出场景 → Godot Bank → 增量更新已有 Bank」，保持原来的导出范围，选择刚才的 `bank.json`。默认每半秒检查一次入口。新内容通过校验后恢复动作、时间、暂停状态和仍存在的外观，独立时钟按当前时间重建。可用 `bank_loaded`、`bank_rejected` 和 `using_fallback` 检查结果。`reload_bank()` 立即重读。

固定游戏内容可在入树前将 `hot_reload` 设为 `false`。同一 Bank 入口、同一版本的后续角色可以复用已准备的场景数据与贴图，独立保留时钟、外观、特效和绘制节点。需要外部更新时，把 `bank_path` 指向解压目录的绝对路径或 `user://` 下的入口，并启用 `hot_reload`。

Bank v2 使用项目资源 ID。选中节点后，在检查器选场景、预览动作、试穿外观或拖动播放头。保存默认动作使用「设为默认」，可撤销。预览外观和时间只影响当前实例。游戏脚本可调用 `list_assets()`、`select_asset(id)`、`list_actions()` 和 `bank_status()`。`preview_action(id, seconds)` 暂停并静默定位。

运行中发现损坏会保留已加载版本，重新启动时可回退到 `previous.json`。旧对象保留在 `objects`，请整体复制目录。启用插件时，游戏导出自动收集 `res://motion_bank/` 两个入口引用的数据。自定义目录请用导出过滤器包含该目录的 JSON 和 `objects/*.kmo`。打包到 PCK 的内容随游戏构建更新。
