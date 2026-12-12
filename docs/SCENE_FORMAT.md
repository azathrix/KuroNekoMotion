# 场景资源、节点与引用实例

> 历史结构说明（0.12 及以前）。0.13 的有效格式、根用途、独立换皮与操作入口以 [预设模型](PRESET_MODEL.md)、[使用指南](USER_GUIDE.md) 和 [Godot 接入](GODOT_RUNTIME.md) 为准；以下旧格式或旧界面描述不代表当前兼容能力。

每份 `.atelier.json` 工程都表示一棵场景节点树。角色、环境和特效仍可保留用途标签，但它们使用相同的结构与渲染能力。节点可包含图片、骨骼、挂点、粒子、拖尾和普通分组，也可引用另一份源场景。

## 源定义与实例

`sceneLibrary` 保存共享源定义。实例根节点是普通 `group`，`sceneInstance.resourceId` 指向源定义。实例根节点的位移、旋转、缩放、透明度关键帧属于它自己。`bindings` 按主场景的动作 ID 选择源动作及开始时间、重复设置。源动作的事件不会复制到主场景，游戏的事件调用仍由主场景和游戏代码明确决定。

```json
{
  "sceneLibrary": {
    "blade": {
      "name": "刀光",
      "revision": 2,
      "scene": {"format": "atelier-motion", "version": 2}
    }
  },
  "bones": [{
    "id": "weapon_fx",
    "kind": "group",
    "sceneInstance": {
      "resourceId": "blade",
      "scale": 0.6,
      "z": 3,
      "bindings": {
        "attack": {"sourceClip": "strike", "at": 0.2, "repeat": false}
      }
    }
  }]
}
```

示例只展示引用字段，实际文件仍包含完整画布、节点、图层和动作数据。底层继续兼容 v2 的 `bones` 数组与 `parent` ID，逻辑结构是节点树。`scale` 是实例创建时的静态缩放，根节点的动画缩放在它之上继续叠加。`z` 标记实例绘制区间，同一实例内部保留源图层与特效的相对顺序。源更新增加图层时，后来手工加入的前景仍保持在它上方。

一个实例可在多个主动作中绑定不同的源动作。它只保存一份展开后的节点与图层，各主动作持有对应轨道。没有绑定的主动作中，该实例的引用内容关闭。普通用户自行添加在实例根下的节点仍属于主场景。

## 编辑与缓存

网页渲染器使用展开后的节点、图层和动画轨道。展开内容是可重建缓存，使用 `instanceOwner` 指向实例根；缓存节点与图层在界面中只读。手工编辑和 AI 命令都不能绕过这个限制。

进入源场景编辑后，只有应用源修改，父场景中的共享资源才会更新。源更新重建所有直接与间接引用，保留每个实例自己的根节点及其关键帧。解除引用会保留当前视觉结果，恢复源节点的锁定设置，转换成可以独立编辑的普通节点。

`sceneInstance.cache` 记录源关系与实际展开内容的指纹。改动源定义、动作绑定或主动作结构后需要重建；直接改动只读缓存会被校验发现。它是用于一致性检查的编辑器指纹，不是访问控制或文件签名。

工程保存包含源定义、引用关系和展开缓存。导入文件时根据源定义重新构建缓存。浏览器没有监听外部磁盘文件的修改；可使用「从文件更新源场景」明确载入新版本。

## 嵌套与依赖

源场景可以继续引用场景库内其他资源。库是共享的，因此修改叶资源会传播到外层实例和直接使用该资源的实例。打开源场景时保留共享库身份 `sceneLibraryId`；编辑完成后只合并可达依赖，不把整份库或旧的自身定义复制为递归依赖。

外部文件中的同名资源 ID 与当前库内容冲突时，导入会分配新 ID 并重映射引用，不会覆盖当前资源。源资源互相循环引用、缺少依赖或动作绑定失效时，操作整体拒绝并保留原工程。

当前限制为 32 份资源、8 层嵌套，以及主场景展开后 2500 个节点。每份被引用源场景展开后最多 250 个节点，沿用已有动画嵌入器的单次预算。特效节点、粒子和时段继续遵守 [特效预算](FX_CONTRACT.md)。

## Godot 播放

`flattenScene()` 根据共享定义重建最终视觉数据，并移除场景库、引用信息、只读缓存标记与源编辑上下文。Godot 继续读取现有 `AtelierMotionPlayer` 数据，网页端和导出端使用同一份展开结果。

这是编辑器中的可复用场景引用，当前 Godot 导出不生成原生 `PackedScene` 继承关系。子场景动作按主动作绑定编译到同一播放器，游戏如果需要分别控制两个对象，应将它们各自的源场景导出并创建独立播放器。运行时寻路、目标、碰撞、命中、对象创建与销毁仍由游戏控制。

当前引用分支不支持子节点覆盖编辑，也不支持带引用实例的动作整体或区间变速。可以打开源场景调整，或解除引用后独立编辑。实例根节点的普通关键帧仍可编辑。

## 模型 API

`dist/scene-model.js` 的修改函数均在副本上编译和校验，成功后才一次替换传入工程内容。失败时传入对象保持不变。

| 函数 | 返回与行为 |
| --- | --- |
| `addSceneResource(project, source, {id?, name?})` | 返回资源 ID，导入源定义与可达依赖 |
| `instantiateScene(project, resourceId, options)` | 返回实例根 ID，选项为 `parent, clipId, sourceClip, at, repeat, x, y, scale` |
| `updateSceneResource(project, resourceId, source)` | 返回新版本号，更新所有引用 |
| `setSceneBinding(project, instanceId, clipId, options)` | 设置源动作、开始时间和重复；传 `null` 关闭此主动作 |
| `duplicateSceneInstance(project, instanceId)` | 返回新根 ID，独立根轨道继续引用同一源 |
| `makeSceneLocal(project, instanceId)` | 返回根 ID，保留视觉并解除引用 |
| `deleteSceneInstance(project, instanceId)` | 返回父节点 ID，删除实例并清理缓存贴图 |
| `refreshSceneInstances(project)` | 重建当前引用缓存，原子更新 |
| `openSceneResource(project, resourceId)` | 返回可直接在编辑器打开的源场景副本，带共享库与展开缓存 |
| `flattenScene(project)` | 返回无引用元数据的展开副本，不修改输入 |
| `validateSceneCache(project)` | 返回缓存一致性错误数组 |

新建或删除主动作需要同步其 `bindings`；复制主动作时应复制旧绑定到新动作 ID，然后调用 `refreshSceneInstances()`。主动作切换循环、资源图片转为内嵌数据后也要重建。普通实例根的动画关键帧不会改变缓存关系。
