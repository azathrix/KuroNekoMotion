# Godot 游戏调用示例

这是一个可直接运行的 Godot 工程，用实际角色、粒子预设展示游戏如何调用 Atelier Motion 导出的内容。编辑发生在网页编辑器；这个工程只负责播放和游戏控制。

## 运行

用 Godot 4 打开本目录的 `project.godot`，按 F6 / F5 运行。已在 Godot **4.7.2** 实际执行脚本与运行检查。其他 Godot 4 小版本未逐一验收。

也可从仓库根目录运行：

```sh
godot --path examples/game-consumer-v15
```

三个 `.motion.json` 均使用统一预设格式。角色的常态和重损图片内嵌于 JSON；粒子资产没有图片依赖。直接解压整个示例目录即可使用，不需要下载额外插件。

## 操作

| 控件 | 可观察结果 |
| --- | --- |
| 每个角色的 Attack | 播放该角色的攻击；实际动画 `hit_01` 事件触发一个独立的飞行特效。 |
| Take hit | 游戏直接调用受击，结束后返回待机。 |
| Change skin | 常态 / 重损外观切换；当前动作时间和另一个角色不变。可在攻击中或暂停时切换。 |
| Pause / resume | 游戏同时暂停 / 继续动作和投射物移动，保留各自时间。 |
| Stop flights | 停止当前飞行物的位置和局部视觉播放；三秒生命周期仍会回收它们。 |
| Clear effects | 清理现有特效。飞行实例回到对象池，之后再次攻击会复用；爆炸实例直接销毁。 |

两个角色引用同一份 JSON，但使用两个 `AtelierMotionPlayer`，所以动作、时间和外观可分别控制。第二个角色用游戏节点的负 X 缩放镜像显示；这属于 Godot 世界变换，预设的 `setupTransform` 缩放本身仍为正值。

## 游戏与资产的边界

`character.motion.json` 来自编辑器已有角色示例，保留待机、普攻、连击、重击、技能和受击等原有动作。本示例界面使用待机、第一段普攻和受击。新增 `weapon_tip`、`target_point` 两个挂点，并保留两套实际外观。动作美术质量沿用当前演示素材，不代表新的专业动画质量验收。

`projectile.motion.json` 是飞行时的局部辉光和粒子；`impact.motion.json` 是一次性火花爆发。两者与角色使用同一个播放器，没有为 Godot 重新制作一份粒子效果。

`game_consumer.gd` 负责目标、运动速度、接近目标时的命中、受击调用、暂停、生命周期、对象池和销毁。这里的距离判定只是可运行的游戏示例；正式游戏可替换为自己的碰撞和伤害系统。

### 挂点与世界坐标

角色动画事件调用实际的游戏函数：

```gdscript
var source = actors[source_index]
var socket_world: Vector2 = source.to_global(source.get_anchor("weapon_tip"))
visual.global_position = socket_world
visual.play_animation("flight")
```

发射后特效是游戏下的独立节点，不再挂在武器下面。游戏每次更新重新读取目标的 `target_point` 世界坐标，控制飞行位置。命中时独立创建爆炸，并根据 `animation_finished` 销毁。

### 初始变换与动画

示例角色根和粒子节点包含非零 `setupTransform`，用于验证初始位置、旋转、非等比缩放与动画组合。初始变换不写进关键帧。图层、蒙皮、挂点和粒子使用相同的数据契约。

### 明确未包含的功能

- 子预设在一个播放器内各自运行的独立动画调度；独立游戏对象在本例中使用独立播放器。
- 游戏世界运动自动产生的历史长尾。飞行光效是局部粒子，移动整个播放器会整体移动当前局部效果。
- 真实战斗规则、物理绳索、AI 制作或动画混合。

## 自动验证和重新生成

从完整源码仓库根目录运行：

```sh
node scripts/check-game-consumer-v14.mjs --output=examples/game-consumer-v15
```

脚本使用当前编辑器的 `exportRuntime` 导出示例，再启动实际 Godot 执行 `consumer_check.gd`。`GODOT_BIN` 可指定 Godot 可执行文件。仅重新生成资产可以加 `--prepare`。

验证会实例化真实 `game_scene.tscn`，以固定时间步调用同一套运行回调，验证动作事件、外观、挂点、游戏命中、回收复用与销毁。此外，它使用网页编辑器的生产采样函数生成期望值，核对原生播放器的蒙皮顶点、挂点和粒子。

`skin_placement.motion.json` 是额外的数值验证预设，不会出现在游戏画面中。它让一张蒙皮图片同时受到自身分支和外部分支骨骼影响，并在根、容器、图片节点及外部骨上分别设置不同初始变换，检查摆放后是否出现重复变换或部分顶点不跟随。

- `report.json`：机器可读结果、实际 Godot 版本与 runtime SHA-256。
- `native-output.txt`：本次原生检查输出。
- `expected.json`：由当前 JS 采样器生成的对照数据，可重新生成。
- `manifest.json`：资产列表和示例所覆盖的能力。

这些是无窗口原生运行与数值检查，不能替代画面审美、跨设备性能或独立用户体验验收。

## 接入自己的游戏

复制 `motion_player.gd` 和需要的 JSON 到自己的项目，以 `game_consumer.gd` 中的调用方式为参考即可，不必复制示例 UI。导出成品游戏时，在 Godot 的非资源文件过滤器中包含 `*.json`，保证预设 JSON 进入游戏包。
