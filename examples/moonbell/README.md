# 月铃 · 枫庭连舞

用 **Godot 4.7** 导入本目录下的 `project.godot`，按 **F6 运行 `demo.tscn`** 或按 **F5 运行项目**。启动后澪先听风，再连续施放三式。贴图已经嵌入四份 `.motion.json`，运行时不依赖编辑器、Node.js 或网络。

| 按键 | 动作 |
| --- | --- |
| `1`、`2`、`3` | 单独播放流光、挽月、星落，切到手动模式 |
| `Space` | 播放完整连击 |
| `A` | 切换自动演示 |
| `P`、`S` | 暂停 / 恢复、切换 0.35 倍速度 |
| `R`、`H` | 回到待机、显示或隐藏提示 |

## 在自己的场景里调用

把 `duel.tscn`、`duel.gd`、`motion_player.gd` 和四份 `.motion.json` 放在同一目录。把 `duel.tscn` 拖进自己的场景，命名为 `Moonbell`。视口按 1600 × 900 设计，原点在左上。已有 `AtelierMotionPlayer` 的项目请复用一份同版本脚本，调整 `duel.gd` 的 `preload` 与 `duel.tscn` 的脚本引用，避免重复注册全局类名。

```gdscript
extends Node2D

@onready var duel = $Moonbell

func _ready() -> void:
    duel.contact.connect(func(stage, point): print(stage, "  ", point))
    duel.finished.connect(func(action): print(action, " finished"))
    duel.play_action("combo")
```

`play_action` 接受 `attack_01`、`attack_02`、`attack_03`、`combo`。动作进行中或名称无效时返回 `false`。调用 `reset()` 可以中断并复位。`set_speed(0.0)` 暂停四个播放器，`set_speed(1.0)` 恢复。镜头、快捷键、自动循环和合成铃声都在 `demo.gd` 中，单独放入 `duel.tscn` 时由你的游戏接管。

| 资源 | 播放内容 |
| --- | --- |
| `garden.motion.json` | 庭院的 `idle`，持续飘动的枫叶、萤火、雾与水光 |
| `mio.motion.json` | `idle`、三式、`combo`，含角色、掌心星、阵纹、弧光和拖尾 |
| `lantern.motion.json` | `idle`、`hit_01` 至 `hit_03`，每次命中立即切换反应 |
| `bloom.motion.json` | `hit_01` 至 `hit_03`，按接触瞬间的位置独立播放 |

只用主角时，可以给一个 `Node2D` 挂 `motion_player.gd`，调用 `load_asset("res://mio.motion.json")`，成功后调用 `play_animation("attack_02")`。`get_anchor("heel")` 返回角色的局部足底位置。打包可执行游戏时，在 Godot 导出预设的非资源文件过滤器里加入 `*.motion.json`。

## 从黑猫动画编辑器重新导出

打开「月铃 · 连击示例」。在时间轴选择要修改的动作，点击阶段标记检查接触帧。编辑 `combo` 会改变连击，编辑 `attack_0x` 会改变单招。庭院取 `idle`，受击和命中光取 `hit_0x`。保留四个顶层分支、灯灵的 `target` 和角色的 `hit_01`、`hit_02`、`hit_03` 事件。选择「导出 → 月铃 · Godot 交互示例」，解压到新目录后即可运行。

完整演示 `showcase` 是可单独调整的时间轴。要看这条时间轴和全部九个动作，请选择「导出 → Godot 运行包」。各条时间轴的关键帧相互独立。交互示例中事件表示这场演出的接触时刻，实际游戏可在 `duel.gd` 的 `_on_marker` 中接入自己的目标与命中判定。暂停不改变已经播放的短音效。
