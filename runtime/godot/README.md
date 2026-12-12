# Atelier Motion · Godot 预设播放器

完整解压 ZIP，用 Godot 打开本目录的 `project.godot` 并运行。演示自动打开 `asset.motion.json`。动作与外观下拉框读取包内已有内容；播放器不制作新动作或图片。

角色、特效、场景和通用预设共用同一个 `AtelierMotionPlayer`。唯一 Node 或 Node2D 根的 `preset.type` 声明用途，内部图片、骨骼、蒙皮、粒子、拖尾、动作和换皮按实际内容工作。场景是较大的预设，不使用另一套播放器。

当前只接收 `version: 2`、`renderMode: "layers"` 且包含有效根用途声明的预设。v1 整图工程和缺少根声明的旧文件直接拒绝，没有自动迁移或格式兼容分支。

基础 Node 对应 `kind: "node"`，只组织层级，没有位置、图片附件或姿势轨道；Node2D 对应 `kind: "group"`，其余空间节点继承它的二维能力。Node 会断开父子之间的变换与动画透明度继承。源预设为 Node 根时，编辑器实例使用显式 Node2D 放置容器，源文件仍保留 Node。更新资产时请同时更新运行包中的播放器，早期同为 v2 的播放器不一定实现 Node。

## 接入已有游戏

复制 `motion_player.gd` 和 `asset.motion.json` 到游戏。把脚本挂到一个 `Node2D` 上，用 `preset_path` 指定文件，或调用 `load_asset(path)`。加载后通过 `get_preset_type()` 获取根用途；用 `play_animation(name)` 播放已有动作，`set_appearance(name)` 切换实际贴图。成功加载时发送 `preset_loaded(name)`。

通过 `get_anchor_names()` 查看挂点 ID；`get_anchor(id)` 返回空间节点的预设局部坐标。基础 Node 没有枢轴，`has_anchor(id)` 返回 false。游戏需要世界坐标时使用播放器的 `to_global()`。游戏控制实例创建、世界位置、目标、碰撞、命中和生命周期。所有用途使用相同 API。

## 预设引用与运行边界

可编辑 `.atelier.json` 保留预设源定义和引用关系；导出时把引用展开成主预设的节点、图片层、轨道和特效时间窗。运行时用一个播放器采样主预设，不生成 `PackedScene` 引用树，也不为每个内部引用提供独立动作调度。游戏需要独立控制角色、导弹或爆炸时，分别创建独立播放器实例。

网页中的项目资源、目录、多个预设标签页和 Ctrl S 保存属于编辑端；`.atelier-project.json` 是完整项目备份，播放器不加载这个容器。Godot 继续只读取导出的 `asset.motion.json`。

空间根或子 Node2D 的关键帧负责预设内部运动；游戏对播放器或其父节点施加的世界变换作用于整个结果。粒子与拖尾依照已制作的局部动画历史采样，不会自动记录游戏实例之前的世界位置。当前没有链条、绳索或衣物物理求解器，外部根运动不会自动触发物理摆动，也没有占位物理接口。

姿势、蒙皮顶点和粒子历史当前由 CPU / GDScript 计算，再提交给 Godot 的常规绘制节点。没有 GPU 蒙皮、通用 Shader 图或 HDR / Bloom，不应将数值一致性检查当作大规模或移动设备性能验收。

完整 API、坐标约定和验证方式见 `GODOT_RUNTIME.md`。无需安装第三方插件。

## 子预设的独立换皮

`get_preset_roots()` 返回主根与子根的 `{id, type, name}`。`get_preset_type(root_id)`、`list_appearances(root_id)`、`get_current_appearance(root_id)` 可查询指定根。`set_appearance(appearance_id, root_id)` 只修改该根的贴图，保留其他实例、动作时间和暂停状态。省略根 ID 表示主预设。

子根的数据是 `preset: {type, appearance, appearances}`，图片层通过 `appearanceRoot` 指向该祖先根。所有基础纹理与外观覆盖均保留；同源角色放在同一场景中可以分别换皮。子动画仍展开到主动作时间轴，独立换皮不会创建独立动作播放器。静态预设需要一个空动作，空的 `animations` 数组不属于有效运行包。
