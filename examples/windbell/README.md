# 风铃 · 云上引风

用 **Godot 4.7** 导入这里的 `project.godot`，按 **F5**。澪会循环演示听风、托铃、踏步推掌、腾空和落地。按 `B` 打开骨架，按 `M` 叠加变形网格，再按 `S` 慢放。金色标出身体骨骼，青色标出红绸、发梢和衣摆等部件，白圈标出手掌与足底。

| 键 | 操作 |
| --- | --- |
| `1`、`2`、`3` | 播放托铃、推掌、腾空，结束后回到待机 |
| `Space`、`R` | 重播全段、回到待机 |
| `B`、`M` | 分别开关骨架与三角网格 |
| `P`、`S`、`H` | 暂停或恢复、切换 0.32 倍速、隐藏或显示提示 |

## 把澪放进自己的游戏

将 `mio.tscn`、`mio.gd`、`mio.motion.json`、`motion_player.gd` 放在同一目录。把 `mio.tscn` 拖入自己的场景，节点名保留为 `Mio`。贴图内嵌在 JSON 中。项目已包含同版本 `AtelierMotionPlayer` 时，将 `mio.gd` 首行的路径改为已有脚本的路径，整个项目只保留一份播放器。

```gdscript
extends Node2D

@onready var mio = $Mio

func _ready() -> void:
    # 把脚下的角色原点放到父节点坐标 (480, 560)。
    mio.scale = Vector2.ONE * 0.65
    mio.position = Vector2(480, 560) - mio.transform.basis_xform(mio.get_anchor("mio"))
    mio.cue.connect(func(marker, point): print(marker, "  ", point))
    mio.animation_finished.connect(func(_name): mio.play_animation("idle"))
    mio.play_animation("strike")
```

`mio.tscn` 自带待机、角色、投影、风纹、粒子与拖尾。`terrace.motion.json` 由演示场景单独加载。快捷键、铃声与单招结束后的自动待机由 `demo.gd` 控制。暂停会冻结画面，已经触发的铃声自然衰减。多个澪可以用不同的速度、动作和位置。

- `play_animation()` 接受 `idle`、`summon`、`strike`、`leap` 和 `showcase`。`seek_time(25.0 / 30.0)` 可在 `strike` 中定位到推掌帧，定位不会触发事件。`set_overlay(true, false)` 只显示骨架，`set_overlay(false, false)` 关闭两种叠加。
- `get_anchor()` 返回播放器的局部画布坐标。原始画布为 1600 × 900，`mio` 在 `(665, 799)`。`cue` 传出事件名和当帧挂点的世界坐标。`summon` 取远侧掌心 `palm_r`，`release` 和 `crest` 取近侧掌心 `palm_l`，`step` 取 `sole_r`，`lift`、`land` 取 `sole_l`。移动、碰撞和目标由游戏处理。
- 打包游戏时，在 Godot 导出预设的非资源文件过滤器中加入 `*.motion.json`。

## 带着编辑结果重新导出

在 KuroNeko Motion 打开「风铃 · 骨骼示例」，选中前臂，点时间轴「录制」，用旋转工具拖动控制环，再关闭录制。选择「导出 → 风铃 · Godot 交互示例」，解压到新目录后按 F5 运行。整段演示与单招各自存键，修改 `strike` 后按 `2` 看单招，修改 `showcase` 后按空格看全段。

保留 `windbell` 根、`mio` 和 `terrace` 顶层分支、四个掌足挂点、`root` 与五个动作 ID。云台分支单独绘制在角色后方，新增角色部件放在 `mio` 下。若要混合前景与背景的绘制顺序或改变分支结构，可以用「导出 → Godot 运行包」在同一播放器中播放完整时间轴。
