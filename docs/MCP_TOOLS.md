# 黑猫动画编辑器 · 本机 MCP 工具

## 连接当前编辑器

1. 在桌面版打开工程，选中要操作的场景标签和动作，点击「工具 → 开启本机 MCP」。保存状态旁出现 MCP 时已开启。网页编辑器没有本机管道。
2. 在同一 Windows 用户下，用安装了 Node.js 的 MCP 客户端配置一个 stdio 服务。命令为 `node`，唯一参数为 `kuro-mcp.cjs` 的绝对路径。推荐 Node.js 22 或更新版本，独立脚本无需安装其他包。源码中的脚本在 `scripts/kuro-mcp.cjs`。
3. 客户端启动服务后，先运行 `get_project` 和 `get_hierarchy`，核对当前动作、帧率和标识。服务在编辑器关闭时仍可列出工具，调用场景工具会提示连接失败。
4. 完成工作后在编辑器中关闭 MCP。重新加载页面或退出应用也会撤销连接。关闭期间客户端可以保持运行，下次调用时会重新发现已开启的会话。

以下配置适用于读取 `mcpServers` 的客户端。请把示例路径改成实际位置。

```json
{
  "mcpServers": {
    "kuroneko-motion": {
      "command": "node",
      "args": ["D:/KuroNekoMotion/kuro-mcp.cjs"]
    }
  }
}
```

启用后，同一用户下能读取本地会话文件的程序可访问当前编辑器。仅在信任本机客户端时开启。桌面端使用随机命名管道和会话令牌，脚本通过标准输入输出收发 JSON，无需开放网络端口。工具不提供脚本执行、任意文件读写或工程路径访问。若将模型接入远程服务，请自行确认客户端是否会发送场景信息和截图。

## 时间与坐标

- 帧号从 0 开始，秒数等于帧号除以当前时间轴的 `fps`。每个动作的 `lastFrame` 是可输入的最大整数帧号。循环动作在精确终点显示作者设置的末帧。
- 姿势通道为 `x`、`y`、`rotation`、`sx`、`sy`、`opacity`。位置是相对绑定姿势的局部动画位移，单位为像素。旋转单位为度，顺时针为正。缩放倍数范围 0.001 至 100，透明度范围 0 至 1。
- 工具操作当前场景和动作。先用读取命令取得真实的节点、图片图层和纹理 ID。显示名称可能重复。引用实例的内部节点与图层只读，请在源场景编辑。锁定节点和由接地约束自动控制的腿脚轨道不可直接写入姿势。

## 查看与预览

| 工具 | 参数 | 结果 |
| --- | --- | --- |
| `get_project` | 无 | 当前场景、动作列表、帧率、播放头、选区、画布、纹理 ID 和尺寸。省略原图数据 |
| `get_hierarchy` | 无 | 节点 ID、父级、类型、锁定情况、关键帧数量，图层归属、网格类型及顶点数量 |
| `get_pose` | 可选 `frame`、`nodeId`、`layerId` | 姿势通道、世界变换和当前图片。指定节点可读取其关键帧，指定图层可读取顶点、权重、形变和图片关键帧。两者同时指定时图层须属于该节点 |
| `seek` | `frame` | 将编辑器播放头移至指定帧 |
| `play_range` | `start`、`end` | 使用时间轴选区循环预览，起点须早于终点。用 `seek` 暂停并定位 |
| `capture_frame` | 可选 `frame`、`size` | 透明 PNG，默认当前时间，正方形边长默认 1024 像素 |
| `capture_sheet` | `start`、`end`，可选 `step`、`columns`、`size` | 多帧透明 PNG。默认每帧采样，自动分列，每格默认 256 像素 |

截图按动作内容渲染，包含图层换图和可见特效，不含编辑器面板、选中框、骨骼辅助线或临时过渡预览。截图不会移动播放头或写文件。返回内容中 `text` 为 JSON 元数据，`image` 为 PNG。拼图从左到右、从上到下，所有帧共用同一套取景和缩放。元数据的 `times` 为秒，`frames` 为对应帧号，`transform` 将场景画布坐标映射到每格内的像素坐标。

`step` 为正整数，采样至最后一个不大于 `end` 的帧。拼图最多 36 格，列数不能超过格数。单格边长 32 至 1536 像素，整图单边不超过 4096 像素，总面积不超过 4,194,304 像素。超限时请增大 `step`、缩小 `size` 或分段截取。

## 编辑

| 工具 | 参数与行为 |
| --- | --- |
| `set_pose` | 写入当前时间或指定 `frame` 的姿势关键帧。单个节点传 `nodeId` 和 `values`，多个节点传 `poses` 数组。每个节点只能出现一次。任一项无效时整批不生效 |
| `set_key` | 传 `nodeId`、`frame`、`property` 和数值 `value`。只设置一个姿势通道，插入时保留其他通道的采样值 |
| `set_curve` | 传 `nodeId`、`frame`、`curve`。修改已有姿势关键帧之后的区间，作用于该帧的全部通道。可选 `linear`、`smooth`、`step`、`bezier`。仅 `bezier` 需要 `points` 数组，依次为 x1、y1、x2、y2，各分量在 0 到 1 之间 |
| `set_attachment` | 传 `layerId`、`frame` 和已有纹理 ID `texture`。仅支持普通图片图层。可传 `rect` 裁区、`width` 和 `height` 显示尺寸、`x` 和 `y` 偏移、`textureOverrides` 外观到纹理 ID 的映射。替换该帧的整条换图记录，省略裁区时使用完整纹理 |
| `set_weight` | 传 `layerId`、`vertex` 和 `weights`。仅支持普通 `skin` 网格。替换这个顶点的所有骨骼权重，作用于全部动作。每个顶点对应 1 至 4 个不重复的骨骼，权重均为正，和须为 1 |
| `set_deform` | 传 `layerId`、`frame`、`vertex`、`x` 和 `y`。仅支持已有 `surface` 三角网格。写入绑定空间中的形变偏移，单位为像素。可选 `influence` 只设置指定影响项。省略时该顶点的各影响项写入相同偏移 |

顶点和影响项从 0 开始计数。普通蒙皮的顶点按行排列，每行有 `cols + 1` 个顶点。三角网格按 `get_pose` 返回的 `weights` 顺序排列，`deform` 数组按顶点再按影响项依次存放 x、y 偏移。新建形变关键帧会保留其他顶点在该时刻的采样值。

## 一次可撤销的调整

事务期间画布和时间轴实时显示修改，编辑器暂停手动编辑。按 Esc 或点顶部「放弃并断开连接」会撤销本次未提交的改动并关闭 MCP。平时可用「工具 → 关闭本机 MCP」。如有尚未确认的手动试摆或正在输入数值，请先处理完再请求写入。

在同一条客户端连接中依次调用下列工具，参数中的示例 ID 和帧号需替换为当前动作中的有效值。

```json
{"name":"begin_transaction","arguments":{"label":"调整手腕与上臂"}}
{"name":"set_pose","arguments":{"frame":8,"poses":[{"nodeId":"upper_arm","values":{"rotation":12}},{"nodeId":"wrist","values":{"rotation":-20,"y":3}}]}}
{"name":"set_key","arguments":{"nodeId":"wrist","frame":16,"property":"rotation","value":0}}
{"name":"set_curve","arguments":{"nodeId":"wrist","frame":8,"curve":"bezier","points":[0.25,0.1,0.25,1]}}
{"name":"capture_sheet","arguments":{"start":8,"end":16,"step":2,"columns":5}}
```

检查结果后，使用 `commit_transaction` 将改动合为一次撤销，或使用 `rollback_transaction` 放弃本次事务。另一个客户端在事务期间无法插入操作。客户端断开时，桌面端会请求回滚未完成事务。已提交的修改可使用 `undo`、`redo` 撤销和重做。提交事务后仍按编辑器的正常流程保存工程。

下列参数分别适用于普通图片、普通蒙皮和三角网格。

```json
{"name":"set_attachment","arguments":{"layerId":"eyes","frame":4,"texture":"face_atlas","rect":{"x":32,"y":0,"width":32,"height":16}}}
{"name":"set_weight","arguments":{"layerId":"sleeve","vertex":3,"weights":[{"bone":"arm","weight":0.7},{"bone":"wrist","weight":0.3}]}}
{"name":"set_deform","arguments":{"layerId":"scarf","frame":8,"vertex":5,"x":2,"y":-1}}
```
