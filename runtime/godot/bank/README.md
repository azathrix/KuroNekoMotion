# KuroNeko Motion Bank · Godot 4.7 试用

用 Godot 4.7 打开解压后的 `project.godot`，运行 `preview.tscn`。接入自己的项目时，复制 `addons/kuro_motion` 和 `motion_bank`，在项目设置启用 KuroNeko Motion Bank，添加 `KuroBankPlayer` 节点。`bank_path` 指向 `res://motion_bank/bank.json`。主动作使用 `play_animation(id)`，子事件通过 `child_event` 取得实例路径。

在黑猫桌面编辑器修改同一场景，选「导出场景 → Godot Bank 试用 → 增量更新已有 Bank」，选择刚才的 `bank.json`。默认每半秒检查一次入口。新内容通过校验后恢复动作、时间、暂停状态和仍存在的外观，独立时钟按当前时间重建。可用 `bank_loaded`、`bank_rejected` 和 `using_fallback` 检查结果。`reload_bank()` 立即重读。

运行中发现损坏会保留已加载版本，重新启动时可回退到 `previous.json`。旧对象保留在 `objects`，请整体复制目录。试用范围是 Godot 编辑器与本机运行。打包游戏须将 `*.kmo` 与 `motion_bank/*.json` 纳入导出过滤器，并在目标平台自行验证。
