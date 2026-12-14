# Godot 播放端接入

角色、场景、特效和通用四种用途的预设共用 `AtelierMotionPlayer`。这个 `Node2D` 只加载、采样和渲染资产并发出动画事件。游戏自行控制实例、世界位置和何时播放。无需安装第三方插件。

当前只接收统一预设：`format: "atelier-motion-runtime"`、`version: 2`、`renderMode: "layers"`。预设有且仅有一个无父级的 `node`（Node）或 `group`（Node2D）根节点，根的 `preset.type` 声明 `character`、`effect`、`scene` 或 `generic`。静态预设也需要至少一个空动作，`animations: []` 会被拒绝。节点类型决定空间能力，用途决定游戏如何归类这个包；内容中的骨骼、图片、蒙皮、粒子、拖尾、动画和换皮使用相同的采样与渲染逻辑。场景是较大的预设，不另设播放器。

v1 整图网格和缺少根用途声明的旧文件直接拒绝，不会自动迁移。所有用途导出同一种 `asset.motion.json`，不再输出按类型分开的 JSON 文件名。图层始终来自真实图片或配置好的程序特效，不会在缺少图层时绘制参考母图。

**资产与播放器应使用同一个编辑器版本导出的文件。** 当前继续使用上述 v2 数据格式，并包含保持帧、Bézier 插值及非空间 Node 语义；`version: 2` 不代表更早的播放器已实现这些字段。更新资产时请同时替换运行包中的 `motion_player.gd`，不要仅复制 JSON。当前加载器会校验节点能力、插值类型和曲线，不会把 Node 当成身份变换的 Node2D，也不会将未知插值降级成线性。

## 选择运行包或 Bank

单个 JSON 可直接使用上述播放器。需要在检查器选场景、增量更新或同场景多角色复用时，导出「Godot Bank」并启用随包插件。单场景 v1 与已保存项目 v2 均提供 `KuroBankPlayer`。入树前指定 `asset_id` 和 `bank_path`，固定内容可设 `hot_reload = false` 让同源角色共享已校验的场景。每个玩家独立调用 `play_animation`、`seek_time` 和 `set_appearance`。两种 Bank 均支持 `reload_bank()`、`bank_status()` 和 `select_asset(id)`。Windows 工程导出时插件自动收集默认目录内当前与上一版入口的依赖。

## 运行随附演示

1. 在网页编辑器中导出 **Godot 运行包 ZIP**，完整解压。
2. 用 Godot 打开 ZIP 内的 `project.godot` 并运行。播放器自动加载同目录的 `asset.motion.json`。
3. 左侧下拉框选择动作，右侧下拉框切换外观。可先暂停，再来回切换常态、轻损和重损核对同一帧。点击 **Open asset JSON** 可替换其他预设。

仓库中的演示工程和下载包使用同一套播放器。如果目录中没有预设，首次启动时等待选择文件。

命令行可用 `--asset` 指定预设文件，命令行优先于自动加载。

```sh
godot --path runtime/godot -- --asset=/absolute/path/scene.motion.json
```

0.36.0 至 0.39.0 的原生对照使用 Windows 上的 **Godot 4.7.1 Mono**。历史版本的 Godot 4.7.2 检查见文末。播放器使用 Godot 4 的 GDScript、`Transform2D`、`Image` 和 `Polygon2D` API。

从 0.39.0 起，导出时将节点的隐藏设置应用到整条分支。隐藏实例的子动画、事件和特效不会运行。需要重新显示时，在编辑器中恢复节点并重新导出。旧工程首次打开时保留原有控制点设置。

## 可运行的游戏调用示例

编辑器“导出”窗口提供独立的 **Godot 游戏调用示例** ZIP；完整源码中位于 `examples/game-consumer-v15/`。它使用两个独立播放器展示待机、攻击、受击和动画中换皮。真实动画事件从武器挂点生成飞行粒子，游戏脚本负责移动、目标命中、特效池复用和一次性爆炸销毁。

示例目录包含配套播放器，目录名和历史报告保留制作时的版本；当前资产应从编辑器重新导出并配套使用运行库。空间节点的 `setupTransform` 与动画独立保存，沿连续空间父链按 `parent × setup × animation` 合成；初始变换同时影响蒙皮、挂点与粒子历史。具体操作和当时已验证的范围见示例目录 README。

## 接入已有游戏

只需复制 `motion_player.gd` 到游戏项目，例如 `res://addons/atelier_motion/motion_player.gd`。它不依赖演示场景或测试脚本。

增加一个 `Node2D` 并挂载脚本。Inspector 中的 `preset_path` 可填任意用途的预设。设置 `autoplay_animation` 时请填该资产实际的动画 ID 或名称。也可让程序根据需要加载。

### 场景与挂点

将导出的文件放到自定目录。这里以名为 `idle` 的动画、名为 `light_socket` 的挂点为例。每种资产可有自己的名称和 ID。

```gdscript
extends Node2D

const Player = preload("res://addons/atelier_motion/motion_player.gd")
var backdrop := Player.new()

func _ready() -> void:
    add_child(backdrop)
    if backdrop.load_asset("res://art/cathedral/asset.motion.json") != OK:
        return
    backdrop.play_animation("idle")
    if backdrop.has_anchor("light_socket"):
        var point := backdrop.get_anchor("light_socket")
        print(backdrop.to_global(point))
```

挂点跟随父节点运动。游戏需要持续跟随时，在更新后重新取坐标。多个实例的世界变换彼此独立。挂点 ID 与显示名称可能不同，用 `get_anchor_names()` 查看资产中显式创建的挂点。玩家、目标、移动、碰撞、外部特效实例化和销毁都留在游戏逻辑中。

### 角色与事件

```gdscript
extends CharacterBody2D

@onready var motion: AtelierMotionPlayer = $Motion

func _ready() -> void:
    # 用代码控制加载时，让 Inspector 中的 preset_path 保持空白。
    motion.animation_event.connect(_on_motion_event)
    motion.animation_finished.connect(_on_motion_finished)
    var result: Error = motion.load_asset("res://characters/hero.motion.json")
    if result == OK:
        motion.play_animation("idle")

func attack() -> void:
    motion.play_animation("attack_01")

func take_damage() -> void:
    motion.set_appearance("light")
    motion.play_animation("hit")

func _on_motion_event(event_name: String, animation_name: String, clip_time: float) -> void:
    if event_name == "hit":
        # 在这里调用游戏自己的命中、音效或特效逻辑。
        print("Hit marker from ", animation_name, " at ", clip_time)

func _on_motion_finished(animation_name: String) -> void:
    if animation_name != "death":
        motion.play_animation("idle")
```

动作名可以使用导出数据中的 `id` 或显示名称。示例中的 `idle`、`attack_01`、`hit`、`death` 需要在角色包中存在；事件名同样由实际关键帧事件决定。

角色原点位于源画布左上角，坐标以画布像素为单位。把 `Motion` 作为角色控制器的子节点，用它自身的 `position` 和 `scale` 设置脚底偏移与游戏世界尺寸。移动、碰撞、生命值、连招判定和命中框由游戏控制器负责。

### 导出游戏时包含资源

若使用 `res://characters/hero.motion.json`，请在 Godot 导出预设的非资源文件过滤器中包含 `*.json`，确保 JSON 进入成品包。默认的内嵌图片形式无需额外图片文件；若改用相对图片路径，把对应图片也加入项目。`res://` 下已导入的图片通过 `ResourceLoader` 加载，兼容 Godot 打包后的资源重映射。

## 播放 API

| 方法 | 行为 |
| --- | --- |
| `load_asset(path: String) -> Error` | 加载任意类型的运行包。成功后处于绑定姿势和暂停状态，失败时保留原资产。相对图片路径以 JSON 所在目录为基准。 |
| `get_preset_type(root_id: String = "") -> String` | 读取主根或指定子预设根的用途。无效 ID 或尚未加载时为空字符串。 |
| `get_preset_roots() -> Array[Dictionary]` | 列出主根与子预设根的 `{id, type, name}`，供游戏发现可调用的稳定 ID。返回值可独立修改。 |
| `get_anchor_names() -> PackedStringArray` | 返回明确标记为挂点的节点 ID。 |
| `has_anchor(id: String) -> bool` | 查询是否存在给定空间节点。可读取骨骼、图片节点和 Node2D 根等实时枢轴；基础 Node 没有枢轴，返回 `false`。 |
| `get_anchor(id: String) -> Vector2` | 返回播放器局部坐标系内的当前空间枢轴。ID 不存在或属于 Node 时返回零向量；通过 `has_anchor` 区分真实原点和不可用节点。 |
| `get_effect_frame() -> Dictionary` | 读取当前采样的粒子、拖尾几何、范围和预算标志的深拷贝，坐标为资产局部像素。用于调试与验证，无副作用。 |
| `get_layer_opacities() -> Dictionary` | 按图层 ID 读取实际叠乘的透明度，不含图层显隐及游戏外部节点的调制。 |
| `play_animation(name, blend_seconds = 0.0, keep_particles = false) -> Error` | 按动作 ID 或显示名称选择动作，从 0 秒开始播放。可指定过渡秒数和旧粒子消退。 |
| `get_clip_states() -> Dictionary` | 按实例读取片段、局部时间、循环次数、时钟模式和透明度。 |
| `get_layer_uvs() -> Dictionary` | 读取各图层在当前纹理上的像素坐标。 |
| `set_appearance(name: String, root_id: String = "") -> Error` | 仅切换主预设或指定子根的实际纹理。保留其他实例的外观、骨骼姿势、暂停状态与动作时间；未知根或外观返回错误。 |
| `seek_time(seconds: float)` | 跳转时间；循环动作取正模，非循环动作限制在时长内。保留原有播放或暂停状态，不发送游戏事件。 |
| `pause()` | 暂停当前动作。 |
| `play()` | 继续当前动作；当前无动作时播放第一个动作；非循环动作已经结束时从头重播。 |
| `is_playing() -> bool` | 查询是否正在播放。 |
| `get_animation_names() -> PackedStringArray` | 获取动作显示名称。 |
| `list_appearances(root_id: String = "") -> PackedStringArray` | 列出该预设根实际拥有的外观 ID。无效根返回空列表。 |
| `get_current_appearance(root_id: String = "") -> String` | 读取主预设或指定子根当前外观；无效子根返回空字符串。 |
| `get_current_time() -> float` | 获取当前动作内时间，循环动作返回取模后的时间。 |
| `get_canvas_size() -> Vector2` | 获取源画布尺寸。 |
| `get_vertex_positions() -> PackedVector2Array` | 返回按图层绘制顺序展平的四角坐标。 |
| `get_render_mode() -> String` | 返回 `"layers"`。 |
| `get_layer_corners() -> Dictionary` | v2 按 layer ID 返回四角坐标副本，位于角色画布坐标系。 |
| `get_layer_vertices() -> Dictionary` | v2 按图层 ID 返回角色画布坐标的顶点副本。蒙皮网格从左上角按行排列，普通四边形按左上、右上、右下、左下排列。 |
| `get_layer_texture_ids() -> Dictionary` | v2 返回当前每个图层实际选择的 texture ID。 |

`playback_speed` 为非负播放速度，默认 `1.0`。设为 `0.0` 时主动作和同步片段停在当前位置，已激活的独立片段仍按实际时间推进。使用 `pause()` 同时暂停所有片段。

| 信号 | 参数与含义 |
| --- | --- |
| `preset_loaded(preset_name)` | 预设与全部图片加载成功。 |
| `animation_event(event_name, animation_name, time_seconds)` | 播放跨过一个事件时发出；时间是动作内标记时间。 |
| `child_event(event_name, animation_id, time_seconds, path)` | 子动作的事件。路径记录每层的实例、片段及循环次数。 |
| `animation_finished(animation_name)` | 非循环动作走到终点时发出一次。 |
| `runtime_error(message)` | 文件、数据、图片或动作选择失败，同时在 Godot 调试输出中记录错误。 |

0 秒事件在开始动作时发送，之后在每次循环越过 0 秒时发送；一次更新跨过多个事件时按时间顺序发送。`seek_time()` 不发送事件。事件回调可以切换动作、暂停或跳转，旧动作尚未发送的事件和完成通知会停止，避免连招切换后继续触发旧动作的命中。

## 版本 2 统一节点与动画

默认新建预设的 Node 根声明如下，根 ID 可自定：

```json
{
  "id": "root",
  "kind": "node",
  "parent": null,
  "preset": { "type": "scene" }
}
```

顶层 `assetType` 不再作为分类输入，也不会进入新的运行包。`get_preset_type()` 默认读取顶层根，传入子根 ID 则读取该子预设的用途；内部用途不会覆盖整个包的用途。修改根用途不应改写子节点、关键帧或蒙皮，也不会禁用某种内容。

节点保存在 `bones` 数组中。`kind` 可为 `node`、`group`、`sprite`、`bone`、`anchor`、`emitter`、`trail`，必须显式填写。每个节点用 `id` 标识，父节点由 `parent` 指定。Node 只组织层级；Node2D 使用 `kind: "group"`，其余可视和空间节点继承 Node2D 的空间能力。Node2D 根需要 `x`、`y`、`tipX`、`tipY` 等绑定坐标，Node 根则不能包含这些字段。

基础 Node 不接受 setup、姿势轨道、图层归属、网格、蒙皮影响或粒子配置。它不是一个会把父变换继续传下去的空 Node2D：Node2D A → Node → Node2D B 中，B 不继承 A 的变换或动画透明度。这与 Godot 的 CanvasItem 直接父级规则一致。播放器的数据矩阵在 Node 处回到单位矩阵和透明度 1，子空间节点从此开始新链；不需要为每个数据节点创建真实 Godot 节点。

空间节点绑定姿势的枢轴 `x, y` 基于完整资产画布，在 `animations[].tracks` 中按 ID 读取关键帧。例如以下关键帧在半秒处将一个空间节点加宽并略微减淡。

```json
{ "time": 0.5, "x": 0, "y": -3, "rotation": 4, "sx": 1.15, "sy": 1, "opacity": 0.8, "easing": "smooth" }
```

- `sx`、`sy` 采用倍率，范围为 0.001 到 100。`opacity` 范围为 0 到 1。这三个通道缺省均为 1，未使用轨道不会留下上一个片段的数值。
- 空间节点先围绕绑定枢轴缩放，再旋转、偏移，并继承连续空间父链的整体变换。取挂点时按相同的矩阵处理。关键帧旋转按最短角度弧插值。每个区间由左帧的 `easing` 决定插值，缺省为线性，具体约定见下节。
- 图层的静态透明度依次乘以绑定节点及连续空间祖先的动画透明度，遇 Node 停止。蒙皮也使用所属节点的透明度，顶点权重只决定位置。图层隐藏仍然优先于动画显示。
- 编辑器中的场景引用在导出时展开成节点、图层、动作轨道和特效时间窗，按主资产时间轴统一播放。运行时的独立游戏实体由游戏代码创建和管理。

### 关键帧插值与曲线数据

`easing` 属于关键帧到下一关键帧的区间，统一作用于 `x`、`y`、`rotation`、`sx`、`sy` 和 `opacity` 六个通道。它同样用于挂点、蒙皮节点和粒子、刀光的历史姿势采样。`u` 为区间内归一化时间，先限制到 `0..1`；端点直接取 `0` 或 `1`。

| `easing` | 区间行为 | `curve` 字段 |
| --- | --- | --- |
| 省略或 `"linear"` | 使用 `u` 线性插值。 | 必须省略。 |
| `"smooth"` | 使用 `u² × (3 − 2u)`，保持原有平滑插值行为。 | 必须省略。 |
| `"step"` | 在 `u < 1` 时保持左帧，到精确右帧时间切换为右帧。 | 必须省略。 |
| `"bezier"` | 用三次 Bézier 的 X 分量反求参数，再取 Y 分量作为插值进度。 | 必填 `[x1, y1, x2, y2]`。 |

例如以下两帧从 `0.25` 秒开始，用自定义曲线向 `0.75` 秒的姿势过渡。右帧的 `step` 作用于其后的区间，不改变前面这段曲线。

```json
[
  { "time": 0.25, "x": 0, "y": 0, "rotation": 0, "sx": 1, "sy": 1, "opacity": 1,
    "easing": "bezier", "curve": [0.25, 0.1, 0.25, 1] },
  { "time": 0.75, "x": 30, "y": -8, "rotation": 25, "sx": 1.1, "sy": 0.9, "opacity": 0.7,
    "easing": "step" }
]
```

曲线端点固定为 `(0, 0)` 和 `(1, 1)`。四个控制值都必须是有限数值且位于闭区间 `0..1`，因此当前曲线不提供过冲。网页和 Godot 使用同一算法：在参数 `0..1` 上固定二分 40 次，比较曲线 X 与 `u`，最后求曲线 Y；不会把 `u` 直接作为 Bézier 参数。`[0.25, 0.1, 0.25, 1]` 是编辑器的初始曲线，运行数据仍须显式保存它。

加载器会拒绝未知或非字符串的 `easing`、缺失或非数组的 Bézier `curve`、长度不为 4 的曲线、非数值或非有限值、超出 `0..1` 的控制值，以及非 Bézier 帧携带的 `curve`。不会补默认控制点、静默裁剪数值或跳过坏帧。加载失败时返回错误并保留当前资产；本版已验证曲线错误不会替换现有几何、播放时间和暂停状态。

循环动作的末帧到下一轮首帧仍使用末帧的 `easing`。如果首帧时间大于零，这个区间会跨过片段零点，保持帧持续到下一轮的首帧时间。非循环片段在首帧之前和末帧之后保持端点姿势。插值只改变姿势进度，动画事件仍按其原始时间触发；`step` 不会推迟命中等事件。粒子和拖尾的循环历史仍按下文的片段边界规则重新开始。

## 场景库、引用与导出边界

编辑器中的角色、特效、场景都可以作为项目里的源预设资源被引用。同一份源预设可以放置多个引用实例，各实例根节点拥有自己的位置、父级、缩放和主动作内的播放绑定。源预设在独立标签页编辑，Ctrl S 提交后刷新当前项目中的引用；未保存草稿不会替换已提交源资源。引用的内部节点属于只读预览缓存；需要独立改动时，可以打开源预设或解除引用。不同项目之间没有外部文件监听或自动同步关系。

项目容器 `atelier-motion-project` 管理权威资源、目录和打开文档，`sceneLibrary[resourceId].projectAssetId` 将预设内的源缓存映射到项目资源。可编辑预设中的 `sceneLibrary` 保存所需源定义，`sceneLibraryId` 标识本地源库，引用根节点的 `sceneInstance` 记录源资源和动作绑定。下载的 `.atelier.json` 保留自包含依赖，并将主预设和源库图片转为内嵌数据；完整项目备份 `.atelier-project.json` 另外保留目录、其他资源和未保存文档。两者都不是游戏运行文件。

源根为 Node 时，实例编译使用明确的 Node2D 放置容器代替该源根在实例中的位置，并承接其直接子节点；源根 ID 映射到实例根。源文档仍保留 Node。源内部其他 Node 不被改写，仍会断开空间继承。Node 根作为独立运行包加载时也保留 Node；游戏对外层 `AtelierMotionPlayer` 施加的整体变换始终可用。

| 文件或使用位置 | 保留的结构 | 播放方式 |
| --- | --- | --- |
| `.atelier-project.json` | 项目目录、权威预设资源、打开文档与图片 | 编辑器工作区备份，Godot 播放器不直接加载。 |
| 编辑器与 `.atelier.json` | 自包含源库、引用关系、实例根节点、可重建的预览缓存 | 源在标签页中编辑，保存到项目后更新引用。 |
| Godot 包中的 `.motion.json` | 展开的节点和图层、固定轨道、子动作引用、粒子和拖尾配置 | 一个 `AtelierMotionPlayer` 采样主动作及其子片段。 |
| Bank 试用工程中的 `motion_bank/bank.json` | 单场景清单入口，引用按内容散列保存的文件 | `KuroBankPlayer` 加载和热更新，保留各播放器独立的状态。 |
| Godot 包中的 `demo_scene.tscn` | 演示界面与播放器节点 | 用于运行和查看 JSON 资产。 |

Godot 导出会先依据源场景库重新生成引用内容，再去除场景库、引用所有权和编辑缓存标记。引用节点的父子变换与可见效果保留在展开结果中。**当前场景引用不会导出为 Godot `PackedScene` 或多个互相引用的 `.tscn` 文件，也没有按引用实例单独切换源动作的运行时调度接口。** 源场景后来发生变化时，需要重新导出游戏使用的运行包。

固定绑定使用展开的姿势轨道和特效时段。0.37.0 起，子场景 Clip 保留片段引用。主动作的 `childTracks` 使用 `subClips` 内映射到实例的动作，重复使用同一动作的多个片段共用其数据。每个稳定实例根保留 `preset.appearance` 和 `preset.appearances`，图层通过 `appearanceRoot` 指向所属根。运行时能独立切换同源实例的外观。

### Godot 4.7 播放接口

```gdscript
player.child_event.connect(func(label, action_id, at, path):
    print(path, action_id, at, label)
)
player.play_animation("idle")
player.play_animation("move", 0.15, true)
```

`play_animation` 需要包里已有的动作 ID 或名字。第二参数是同一骨架的过渡秒数，默认直接切换。过渡从当前姿势开始，旋转取短弧，保留未写通道，图片在中点离散切换。第三参数指定是否让切换前仍活着的粒子继续消退，默认清空。动作遮罩、双图交叉淡化、叠加与惯性过渡没有纳入这个接口。拖尾采样当前动作历史，打断时清空旧拖尾。

主事件继续使用 `animation_event`。子事件使用 `child_event`，`path` 从外到内记录 `instanceId`、`segmentId`、`cycle`。游戏侧可按路径区分同名事件。回调中切换动作会中断上一动作剩余通知。`seek_time` 静默定位并重置独立时钟。`get_clip_states()` 以展开的实例 ID 返回当前子动作、时间、循环、透明度与时钟模式。独立时钟使用播放期间的实际时间，暂停时冻结。

普通图片键支持裁区、尺寸、偏移、外观映射。`get_layer_uvs()` 返回实际纹理的像素坐标。粒子初值与拖尾偏移、宽度按历史采样，透明度按当前时刻。动态 `emitter.rate` 在导出时按速率曲线积分生成 `rateSchedule`，支持粒子图集和纹理拖尾。主场景支持动作外观、部件覆盖、过渡遮罩、外观键、材质和自由网格。嵌套场景使用这些覆盖时会在导出前提示。新运行包请随同版本播放器一起更新。

### 索引附件

`surface` v1 保存 UV、三角形、外轮廓及各骨影响的绑定点。`meshMotion` v1 采样逐影响变形、骨骼剪切、镜像、插槽顺序与裁剪。顶点按原索引返回，轮廓使用起始的 `hull` 个顶点。裁剪多边形最多 128 点。`materials` 六个分量依次为红绿蓝倍率、灰度、闪白和溶解，取值 0 到 1。自动测试核对几何和着色器参数，滤色和边缘采样可能因渲染后端而异。

同一场景包里的战损外观可按子根独立切换。需要游戏分别控制角色动作、导弹位置或爆炸生命周期时，分别导出对应资产，为它们创建独立的 `AtelierMotionPlayer`，并挂到游戏自己的角色、投射物或特效节点下。程序通过 `play_animation()`、`set_appearance()`、挂点和动画事件控制显示结果。运动轨迹、目标选择、碰撞与命中判断，以及何时创建或销毁这些实例，始终由游戏逻辑负责。

## 嵌套预设的独立换皮

主根继续使用工程级 `appearance` / `appearances`。子预设根保存自己的选择与目录，例如：

```json
{
  "id": "actor_left",
  "kind": "group",
  "parent": "root",
  "preset": {
    "type": "character",
    "appearance": "normal",
    "appearances": {
      "normal": { "name": "常态", "texture": "left_normal" },
      "damaged": { "name": "战损", "texture": "left_damaged" }
    }
  }
}
```

这里省略了节点坐标。属于该子预设的图片层含有 `appearanceRoot: "actor_left"`，该根必须是图层绑定节点的祖先。纹理 ID 在导出时完整映射，图层原始 `texture`、`textureOverrides` 和 `appearanceLinked` 保留。选择顺序是该根选中的外观对应的单层覆盖、该根的共享 atlas（若图层允许联动），最后是图层的基础纹理。没有 `appearanceRoot` 的图层使用主根外观。

```gdscript
for preset in motion.get_preset_roots():
    print(preset.id, preset.type, motion.list_appearances(preset.id))

# 用 get_preset_roots() 返回的实际实例 ID 调用。
motion.set_appearance("damaged", "actor_left")
motion.set_appearance("normal", "actor_right")
print(motion.get_current_appearance("actor_left"))
```

两次调用各自只改变指定实例的贴图，保留动画时间、姿势、粒子和场景主根外观。传空 ID 仍表示主预设。子动作由主动作中的片段和时钟控制。游戏需要随时切换某个实体的动作时，给该实体创建独立播放器。

## 版本 2 图层

v2 使用 `format: "atelier-motion-runtime"`、`version: 2`、`renderMode: "layers"`。`canvas`、`bones`、`animations` 保留统一的数据约定；运行时无需 `asset` 或 `mesh` 字段。

| 字段 | 内容 |
| --- | --- |
| `textures` | texture ID 到 `{src, width, height}` 的映射。`src` 为内嵌 PNG/WebP/JPEG 或本地路径；宽高定义 atlas 的源坐标。 |
| `appearances` | 外观 ID 到 `{name, texture}` 的映射，例如常态引用 `normal` atlas、轻损引用 `light`、重损引用 `heavy`。 |
| `appearance` | 初次加载使用的外观；缺省为 `normal`。 |
| `layers[]` | 每层的 ID、名称、绑定骨骼、源 atlas 矩形、画布绘制矩形、层序、可见性、透明度与纹理选择规则。 |

单个图层的关键字段：

```json
{
  "id": "forearm_l",
  "name": "左前臂",
  "bone": "forearm_l",
  "z": 12,
  "visible": true,
  "locked": false,
  "texture": "normal",
  "appearanceLinked": true,
  "textureOverrides": {},
  "rect": { "x": 512, "y": 256, "width": 192, "height": 320 },
  "x": 280, "y": 420, "width": 192, "height": 320,
  "rotation": 0,
  "opacity": 1
}
```

`rect` 指 atlas 元数据坐标中的像素范围；`x / y / width / height` 指绑定姿势在角色画布中的绘制矩形。这两组矩形可以采用不同大小。`rotation` 是围绕绘制矩形中心的静态角度偏移，单位为度；它与动作关键帧中的骨骼旋转叠加。

```text
图层变换 = 骨骼世界增量矩阵
         × T(x + width / 2, y + height / 2)
         × R(rotation_degrees)
         × T(-width / 2, -height / 2)
```

四边形局部坐标为 `(0,0)`、`(width,0)`、`(width,height)`、`(0,height)`。UV 将 `rect` 按纹理元数据尺寸映射到实际解码后的图片尺寸，因此缩放 atlas 图片分辨率时仍可沿用原元数据。所有引用的 atlas 必须能容纳图层的源矩形。

图层按 `z` 从小到大绘制，`z` 相同时保持原数组顺序。`visible: false` 或 `opacity: 0` 的层不显示；`locked` 仅供编辑器使用，不改变游戏播放。

### 图层网格蒙皮

启用蒙皮的图层额外保存 `skin` 对象，仍然使用版本 2。已有项目需要同步更新 `motion_player.gd`。旧播放器会忽略该字段，退回单骨骼显示。

- `cols` 和 `rows` 分别为横向、纵向的格子数量，均为 2 到 16 的整数。
- `weights` 长度为 `(cols + 1) × (rows + 1)`，顶点从左上角逐行排列。每个顶点有 1 到 4 条 `{bone, weight}` 记录。骨骼须存在且不重复，权重大于 0 且不大于 1，合计与 1 的误差不得超过 0.0001。
- 每格沿左上角至右下角分成两个三角形。UV 按顶点在格网中的相对位置映射到图层的 `rect`，切换战损纹理时重新计算 UV，保持原网格和当前动作。
- 每个顶点先按图层的静态位置、尺寸和中心旋转求出绑定坐标，再分别经过影响骨骼的世界增量矩阵，按权重直接求和。此时节点保持单位变换，避免重复应用主骨骼。
- `get_layer_corners()` 和 `get_vertex_positions()` 保留四角约定。需要完整网格时，使用 `get_layer_vertices()[layer_id]`。

### 外观与独立部件

每一层的纹理选择依次为：

1. `layer.textureOverrides[当前外观 ID]`。
2. 若 `appearanceLinked !== false`，使用 `appearances[当前外观 ID].texture`。
3. `layer.texture`。

atlas 模板图层通常使用 `appearanceLinked: true`。手动导入的独立透明 PNG 层可设置 `false`，保留自己的纹理；仍可以通过 `textureOverrides` 为它配置独立的轻损、重损图片。

常态、轻损和重损共享骨骼及动作，仅替换各层实际取样的图片。没有任何程序染色或自动伪造破损。运行时在提交新角色前验证并解码全部纹理，图片缺失时返回错误，保留之前已加载的角色。

### 部件素材 ZIP

网页的 `exportLayers(project)` 按工程实际包含的外观键导出每层透明 PNG，同时附带可重新导入的 `rig.atelier.json` 和 `manifest.json`。包含场景引用时，PNG 对应当前展开图层，`rig.atelier.json` 继续保留场景库与引用关系。

PNG 是独立的源 atlas 切片，不将旋转、透明度、绑定位置或动作烘焙进去，也不修改原 atlas。`manifest` 记录每个 PNG 使用的 texture ID、源矩形和绑定位置。独立于全局外观的部件如果没有覆盖纹理，多个状态会有相同的图片，这是实际数据的结果。

## 粒子与刀光拖尾

带有粒子或拖尾的新资产保持版本 2。接入时请同时更新运行包里的 `motion_player.gd`。它已经包含全部采样和绘制代码，不需要另装 Godot 插件，也不需要在引擎中重建同一套粒子或刀光效果。

`bones` 中的 `kind: "emitter"` 保存 `emitter` 配置，`kind: "trail"` 保存 `trail` 配置。两者使用普通节点层级和位移、旋转、缩放、透明度轨道。发射器可配置连续速率、瞬时数量、固定随机种子、寿命、初速、扇形扩散、重力、出生半径、尺寸与颜色的生命周期变化。拖尾沿自身枢轴或末端的历史动作位置生成渐细、渐隐的带状网格。把拖尾节点挂到武器下面，编辑它在刀尖附近的绑定位置，即可跟随武器动作。

每个动作通过 `effects[node_id]` 的时间窗启用效果。时间窗有 `start`、`end` 和可选 `cutoff`。发射在 `end` 停止，已出生的粒子和拖尾继续按寿命淡出；到 `cutoff` 时整体隐藏。省略 `cutoff` 时采用片段时长，未给该节点配置时间窗的动作不显示它。`start == end` 可以用于瞬时爆发。采样使用十亿分之一秒的边界容差，避免小数时间相加导致漏掉首颗粒子。

暂停、反向拖动时间轴、`seek_time()`、不同帧率播放都会从同一时间和种子还原出同一批几何。循环片段在边界重新开始，没有预热，因此持续飘尘循环可能在边界出现清空与重新积累。需要无缝常驻环境效果时，应在编辑时观察这个边界；当前版本没有引擎后台独立积累粒子历史的模式。

### 资产坐标与游戏世界坐标

粒子 `space` 只接受 `asset` 和 `local`，默认 `asset`：

| `space` | 位置与形状使用的节点变换 | 发射后继续改变预设内的发射器动作 |
| --- | --- | --- |
| `"asset"` | 粒子出生时发射器及其祖先的变换。 | 已出生粒子继续按出生时的变换计算，不被后续发射器动作带走。 |
| `"local"` | 当前时刻发射器及其祖先的变换。 | 已出生粒子也跟随当前发射器运动。 |

速度、重力和出生偏移先在发射器绑定坐标中求值，再应用所选矩阵；两种方式最终都得到播放器局部像素坐标。透明度继续乘以当前节点及连续空间祖先的动画透明度；中间的 Node 同样断开这条链。游戏对整个播放器施加的世界位置、旋转和缩放会作用于完整结果。**`asset` 不是游戏世界空间，当前没有 `world` 模式。**

刀光历史来自资产中已经制作的动作。游戏实时移动导弹时，当前播放器不会自动留下其先前世界位置的长尾。导弹的飞行位置、命中判断、爆炸实例的生成与销毁继续由游戏程序控制；它可以在命中时创建另一个导出的爆发资产并调用 `play_animation()`。当前接口不提供目标追踪或碰撞计算。

### 绘制与检查

发射器和拖尾各自的 `z` 与图片层一起排序，相同 `z` 时效果绘制在图片上方。每个效果节点使用一个批量绘制节点，粒子数量变化不会逐颗创建场景节点。普通混合与加法混合均可用。圆形、发光圆点、菱形火星通过程序绘制。发光圆点共用一张按指定径向渐变生成的 128×128 白色缓存纹理，再按每颗粒子的颜色、尺寸和变换绘制。

`get_effect_frame()` 返回 `time`、`particles`、`ribbons`、`bounds` 与 `truncated`。粒子记录包含中心坐标、二维基矩阵、直径、颜色和粒子年龄；拖尾记录包含采样点、宽度、颜色和四边形。`bounds` 为空时表示没有可绘制效果。返回的数据是独立副本，适合诊断，常规游戏播放无需逐帧读取。

预算限制包括 64 个特效节点、每个节点每帧最多 512 次粒子采样、全资产最多 4096 次，以及每条拖尾 2–64 个采样点。每个节点的拖尾点预算为 256，全资产为 4096。重复和不可见的候选同样消耗预算，避免大量重叠时间窗造成无效计算。超限时 `truncated` 为 `true`，取样顺序固定。这里是保护计算量的上限，不是经过手机性能验证的推荐配置。

网页与 Godot 的几何、采样时刻、颜色和透明度做了数值对照。Canvas 渐变与 Godot 纹理过滤、三角形着色仍可能有细微像素差异，尤其在拖尾自身交叉处；验证不表示两个渲染器逐像素相同。

## 根动画、游戏运动与物理边界

预设内所有坐标以源画布左上角为原点，X 向右、Y 向下。Node2D 根与其他空间节点可以记录位置、旋转、缩放和透明度关键帧，作用于连续空间子链；基础 Node 没有这些轨道。游戏中的 `AtelierMotionPlayer` 是一个普通 `Node2D`：无论数据根是哪一种，游戏都可移动、旋转、缩放播放器或它的父节点，整体结果随之变换。这两层控制可以同时使用。

```gdscript
# 游戏负责把整个预设放入世界，或跟随投射物/角色控制器。
$Motion.global_position = world_target
$Motion.rotation = launch_angle
# 预设动作只负责已制作的局部变化。
$Motion.play_animation("flight")
var socket_world := $Motion.to_global($Motion.get_anchor("tip"))
```

外部 `Node2D` 运动不会反写导出的根关键帧，不会推进或重置动作时间。`get_anchor()` 与图层顶点查询返回播放器局部坐标；需要世界坐标时用 `to_global()` 或播放器的 `global_transform`。粒子和拖尾仍依照预设内的动画与历史采样，外部移动会整体移动已采样结果，不会记录游戏世界中的飞行历史。

当前没有链条、绳索或衣物物理求解器，也没有根速度传入、力、碰撞、物理状态保存或复位接口。通过骨骼关键帧制作的链条动作可以正常播放，但不会因游戏实时移动预设根而自动产生物理摆动。未来如果加入物理，需要定义求解、时间步进及状态重置契约；本版没有提供空接口暗示它已经可用。

### 插值与蒙皮

空间节点使用同一种父子增量矩阵：先围绕绑定枢轴缩放，再旋转、平移并继承连续空间父级，结合独立的初始变换按 `parent × setup × animation` 合成。Node 是明确的继承边界，不参与姿势采样。六个动画通道共用左帧的 `linear`、`smooth`、`step` 或 `bezier` 进度，角度按最短角度弧插值；完整字段约定见“关键帧插值与曲线数据”。未提供的空间轨道使用零位移、零旋转、单位缩放和完全不透明。蒙皮顶点以最多四个、经过验证并归一化的骨骼权重进行线性混合。

当前网页使用 Canvas2D，蒙皮与粒子采样在 CPU 执行；Godot 的姿势、顶点变形与粒子历史也由 GDScript 在 CPU 计算，再交给 `Polygon2D` 或效果绘制节点提交画面。使用 Godot 的渲染管线不等于实现了 GPU 蒙皮、计算着色器或高性能认证。本播放器没有通用 All-in-one Shader、HDR / ACES / Bloom、材质节点图、DQS 或世界空间粒子历史。

## 当前范围

v2 支持真实部件、独立层序、单层静态旋转、显隐、透明度、单层纹理覆盖与骨骼驱动。普通图层保持单骨骼绑定，启用蒙皮的图层按多骨骼权重变形。过渡使用 `play_animation(id, blend_seconds)`，IK 和弹性跟随通过编辑器采样输出，碰撞由游戏处理。大幅转身及新增可见遮挡面仍需要额外美术。旧版整图网格不属于当前预设契约。

## 验证

在源码仓库运行当前契约测试：

```sh
node --test tests/node-v17.test.mjs tests/preset-export.test.mjs tests/fx-export.test.mjs tests/scene-io.test.mjs
```

预设测试覆盖四种根用途使用同一文件布局与运行时、混合图片/骨骼/蒙皮/粒子/拖尾内容保持、导出后根用途与数据往返、嵌套预设展平，以及旧 v1 和缺少根声明文件的拒绝。安装了 Godot 时，还会在临时目录中执行真实原生加载，检查四种用途的共同能力、根动画、外部世界变换、两个同源角色实例的独立换皮与错误加载的原子性。原生检查不包含 GPU 逐像素画面比对。

Node 定向测试导出实际 JSON 并调用 `runtime/godot/tests/node_v17_test.gd`，检查 Node 根、Node2D → Node → Node2D 的继承边界、挂点、蒙皮、透明度和粒子历史，并与真实 Godot 节点树做比较。非法 Node 变换、附件、轨道和蒙皮权重分别拒绝。全套测试与本轮浏览器验收的最终状态见 `docs/VALIDATION.md`；不能用下方历史计数代替当前验收。

### v0.15 原生数值记录

以下是 v0.15 当时的历史记录，在 `Godot 4.7.2.stable.official.ed1daf0bf` 的无窗口模式下获得。该轮播放器 SHA-256 为 `2cf22939a69ee151eacdf80809eecc3e2d817d8da38d4efba0518b49fcbabee4`，不是当前已加入 Node 语义的播放器校验值。两组检查在当时实际加载导出资产并与 JavaScript 采样结果对照，不代表本轮重新运行了这些大批量对照。

在已安装 Node.js、项目依赖和 Godot 的源码目录复现：

```sh
npm run check:easing
npm run check:game-consumer
```

`check:easing` 生成 `examples/easing-v15/`，包含测试资产、期望值、Godot 检查脚本、原生输出和 `report.json`。覆盖 228 个插值求值、14 个动作的 294 个时间样本、保持帧边界两侧与精确边界、循环末帧到首帧、陡峭与交叉 Bézier 控制点、非均匀缩放、透明度、蒙皮、挂点、两种空间的粒子及刀光历史；另有 16 个非法数据案例和真实错误加载后的状态保留检查。事件时间也在保持插值下检查。

| v0.15 插值对照项 | 数量或最大绝对误差 |
| --- | --- |
| 插值进度 | 228 个求值；`1.11 × 10⁻¹⁶`。 |
| 节点姿势通道 | `2.68 × 10⁻⁶` 以下。 |
| 图层几何与挂点 | 3,822 个顶点、2,352 个挂点；`0.000067` 像素以下。 |
| 透明度 | `2.85 × 10⁻⁸` 以下。 |
| 粒子与刀光 | 2,100 颗粒子、977 个拖尾采样点；数值分量误差 `2.63 × 10⁻⁸` 以下。 |

该报告的 `checks: 148795` 包含反复执行的标量、数组和类型断言，不是独立功能数量或用户测试数量。日志中一条 `Bezier keyframes require four curve values.` 错误是特意加载非法曲线的预期结果；其余检查无失败。

`check:game-consumer` 将当前运行库和资产写入 `examples/game-consumer-v15/`，其 `report.json` 记录 390 个通过的原生断言，包含 1,470 个顶点、154 个挂点和 182 颗粒子的数值对照。几何最大误差为 `0.000387` 像素以下，粒子数值误差为 `1.43 × 10⁻¹⁴` 以下。游戏侧流程覆盖两个独立角色、动作中换皮、武器世界挂点、动画事件触发投射物、目标与寿命控制、特效池复用和爆炸销毁；飞行效果仍遵循上述资产局部空间限制。

现有的运行时、图层、蒙皮、统一预设和特效五组原生检查也在同一播放器上重跑，共 237 个断言通过。命令、每组数量和预期旧格式拒绝记录在 `examples/easing-v15/native-regressions.json`。

这些记录验证的是数据合同、采样数学和所列游戏调用流程。它们不代表 GPU 逐像素一致、最终美术动作质量、独立用户可用性、性能或跨设备认证，也不覆盖其他 Godot 小版本。复现插值检查会重新生成 `examples/easing-v15/`；游戏检查只更新指定的 v15 目录，旧 v14 报告保留。

历史版本的复杂动作数值报告保留在对应版本文档中。那些包含旧格式的归档样本不是新预设格式的导入示例，也不代表当前播放器继续支持旧文件。
