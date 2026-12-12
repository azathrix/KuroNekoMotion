# 分层美术资产生成记录

## 0.3 补充

以下记录的是此前生成的 4×4 图集和 48 张历史部件 PNG。0.3 继续复用这些绘画像素，在示例工程中进一步拆分左右脚、握剑手并校准关节，得到 19 个附件；三种状态的最终部件包为 57 张 PNG。没有重新生成整套服装，原图与图集之间的设计差异仍存在。新原画圈选流程位于 source-layers.js，和图像模型重绘流程不同。

独立握剑手与三种状态的互补前臂图片内嵌于 project.json 的 textures，几何通过示例专用 rigParts 注入。它们没有覆盖历史图集文件，也不会自动套用到其他角色。新版素材请使用 `dist/downloads/selene-layers-v3.zip`，不要把下面的历史 16 格分片当作当前完整绑定。

## 原始图集交付内容

本次使用内置 image_gen，以 `dist/assets/hero.png` 中的成年白发黑金哥特剑士为设计参考，**重新绘制**可组装部件，并进一步生成轻度、重度战损纹理。

这不是对原图进行逐像素无损切割。原图被遮挡的躯干、衣料根部和关节连接处由图像生成工具补绘；工具没有从原图恢复真实存在但不可见的像素。

| 状态 | 完整图集 | 尺寸 | 单独部件 |
| --- | --- | --- | --- |
| 常态 | `dist/assets/layered/atlas_normal.png` | 1254 × 1254 RGBA | `dist/assets/layered/normal/*.png` |
| 轻度战损 | `dist/assets/layered/atlas_light.png` | 1254 × 1254 RGBA | `dist/assets/layered/light/*.png` |
| 重度战损 | `dist/assets/layered/atlas_heavy.png` | 1254 × 1254 RGBA | `dist/assets/layered/heavy/*.png` |

每套 16 个透明部件，共 48 张部件 PNG。基础提示词请求 2048 × 2048，工具实际返回 1254 × 1254；保存与元数据使用真实尺寸，没有把较小图片标成 2K。

`atlas_manifest.json` 提供状态和部件顺序索引。每个状态分别有 `normal.metadata.json`、`light.metadata.json`、`heavy.metadata.json`，记录每一格的实际 alpha 包围盒、格内包围盒和建议连接点。

## 图集布局

逻辑布局为 4 列 × 4 行，按行优先排列。因为 1254 不能整除 4，格边界采用：

`round(i × 1254 / 4)`，即 **0、314、627、941、1254**。

单格宽高交替为 313 或 314 像素。部件 PNG 保留整格透明画布，不单独裁紧；这样三种状态使用相同格内坐标。运行时应使用同一组绑定与绘制矩形，不要按不同战损状态的包围盒各自缩放。

| 格序 | 部件 ID | 内容／方向 |
| --- | --- | --- |
| 1 | `head` | 脸、前发和短侧发，带颈部连接，不含长后发和头纱 |
| 2 | `hair_back` | 完整银白长后发，带补全的头顶根部 |
| 3 | `torso` | 颈部到腰的黑金衣服、肩部连接，遮挡区域已补绘 |
| 4 | `pelvis` | 完整遮盖的黑色臀部／腰部衣料连接层 |
| 5 | `upper_arm_l` | 画面左上臂，肩在上、肘在下 |
| 6 | `forearm_l` | 画面左前臂，含握剑手，不含剑 |
| 7 | `upper_arm_r` | 画面右上臂，肩在上、肘在下 |
| 8 | `forearm_r` | 画面右前臂，含放松的手 |
| 9 | `thigh_l` | 画面左大腿，上端髋、下端膝 |
| 10 | `shin_l` | 画面左小腿，含鞋 |
| 11 | `thigh_r` | 画面右大腿，上端髋、下端膝 |
| 12 | `shin_r` | 画面右小腿，含鞋 |
| 13 | `skirt_l` | 左侧长裙片，根部在上，裙摆向左下展开 |
| 14 | `skirt_r` | 右侧长裙片，根部在上，裙摆向右下展开 |
| 15 | `veil` | 完整黑金头纱，有可放置头部的开口 |
| 16 | `sword` | 完整直剑，剑柄在上、剑尖在下 |

`_l`、`_r` 表示画面左右，不表示角色解剖学左右。

## 实际 alpha 包围盒

以下是常态图集的测量值，格式为 `x, y, width, height`，坐标相对于完整 1254 × 1254 图集。透明度测量阈值为 **alpha ≥ 16**。

| 部件 | 常态实际 alpha 包围盒 |
| --- | --- |
| head | 72, 23, 198, 284 |
| hair_back | 339, 7, 264, 302 |
| torso | 693, 9, 202, 300 |
| pelvis | 969, 75, 253, 188 |
| upper_arm_l | 92, 325, 120, 291 |
| forearm_l | 385, 327, 123, 279 |
| upper_arm_r | 732, 326, 116, 286 |
| forearm_r | 1046, 318, 142, 302 |
| thigh_l | 93, 638, 134, 293 |
| shin_l | 433, 636, 89, 292 |
| thigh_r | 716, 638, 132, 292 |
| shin_r | 1063, 636, 89, 292 |
| skirt_l | 50, 945, 194, 305 |
| skirt_r | 380, 947, 195, 300 |
| veil | 656, 949, 209, 300 |
| sword | 1052, 945, 87, 301 |

轻度、重度战损的实际测量结果位于各自 metadata 文件，每个部件都有 `alpha_bbox` 和 `alpha_bbox_in_cell`。生成结果的边缘有少量变动，轻损某些部件边界偏移最多约 7 像素；这不是已经完成像素级图像配准的声明。部件格位置、画布和绘制坐标保持一致，最终关节衔接由分层工程配置确定。

## 透明度清理与不变量

生成图周围出现了低 alpha 的红色、洋红色和白色杂点。对常态图检查时，18,286 个检测到的高饱和红／洋红像素全部位于 alpha 1–15；alpha ≥ 16 区域未检出这些噪色。

技术处理使用 Node.js／Sharp，过程是：

1. 保留图集尺寸和像素坐标。
2. 将 alpha 小于 16 的像素设置为 `RGBA(0, 0, 0, 0)`。
3. 保留其余可见绘画像素。
4. 根据固定格边界裁出 16 张部件 PNG。
5. 重新测量 alpha 包围盒并写入元数据。

清理没有绘制服装、肢体或战损；这些内容均来自实际图像生成。微弱边缘透明像素会被该阈值去除，这是透明背景降噪，不是新的艺术补绘。

为保证身份与武器形状稳定，**轻损、重损图集中的 head、hair_back、sword 三格直接复用常态格像素**。这三种部件在全部外观中逐像素一致。其余 13 格保留各自实际生成的布料磨损纹理。

## 状态设计

| 状态 | 变化范围 |
| --- | --- |
| 常态 | 完整黑金服装、干净丝袜与鞋、完整裙边 |
| 轻损 | 少量灰尘、浅擦痕、金线磨损与轻微布边磨耗，整体轮廓完整 |
| 重损 | 更明显的灰尘与磨痕，外层衣料局部裂口、裙片和头纱毛边，内层保持遮盖 |

三种状态没有血迹、伤口或裸露新增内容。战损来自真实生成的不同衣料纹理，不是通过滤镜改变颜色伪装成损坏。头部、后发和剑使用前述共享像素；剑的损伤提示不进入最终共享剑格。

## 组装参考

各部件元数据中的 `suggested_anchors_in_cell` 为视觉估计的起点／末端，坐标相对于各自独立格图。它们是组装起点，不是已经校验的最终骨骼绑定。

建议按以下关系组装：

- 头部接躯干颈部，后发置于躯干与头部后方，头纱根据面部开口对齐。
- 躯干底部接腰臀衣料层，腿根放在其后并保留重叠。
- 上臂肩部与躯干肩部重叠，前臂上端与肘部重叠；前臂图片已含手。
- 大腿膝端与小腿上端重叠；小腿图片已含鞋。
- 裙片以补全的上端衣料根部接腰部，不跟随大腿单独拉伸。
- 剑柄对齐左前臂的握持手，保持剑作为刚性部件。

推荐先校准头身比例、肩肘髋膝位置，再调裙片和头纱的遮挡顺序。使用不同部件的独立缩放或根节点位置是正常的组装工作：图集为了充分利用每格像素，部件不是按同一世界比例排版。

最终可播放工程中的绑定、部件显示顺序、缩放和关节重叠配置，由分层动画模块维护。本文件不把目测连接点当作已经完成的全部动作验收。

## 生成方式与最终提示词

使用方式：内置 `image_gen`，透明背景参数为 `true`；没有使用 CLI/API fallback。基础图以现有角色为参考，两个战损版本以基础图集为编辑目标。后处理仅包括前述透明度清理、固定格裁切，以及共享部件的图集打包。

### 基础图层

```text
Use case: precise-object-edit / game character layered sprite production. Use the supplied adult silver-haired gothic swordswoman only as the visual design reference. Create a REAL TRANSPARENT PNG PARTS ATLAS, 2048x2048 square, divided logically into exactly 4 columns x 4 rows of equal 512x512 cells, but DO NOT draw any grid, border, label, numbers, letters or background. Exactly ONE isolated fully painted part per cell, centered within its cell with at least 30 pixels clear transparent margin. Repaint hidden surfaces and provide rounded overlapping joint extensions so these parts can form a working 2D paper-puppet character. Same refined 2D anime line art and shading in every part, black velvet/leather clothing, delicate antique-gold embroidery, silver-white hair, ivory stockings, subtle warm skin tones. Adult female, fully clothed, tasteful dark fantasy. All limb segments vertical, proximal joint at TOP, distal joint at BOTTOM, no bent arms or legs; image-left and image-right parts are anatomically compatible, consistent near-front three-quarter angle facing slightly right. Do not include any full assembled person, extra objects, wounds or severed anatomy; these are clean drawing layers like a professional rigging PSD. Precise order, row-major left-to-right: ROW 1 CELL 1: head with face, red-brown eyes, front bangs and short side locks, neck extension, NO hood/veil and NO long back hair; ROW 1 CELL 2: long silver-white back hair mass, no face or body, full hidden crown and back volume; ROW 1 CELL 3: complete torso from neck base and shoulder sockets to waist, white collar and fitted black-gold corset, smoothly completed behind arms, NO arms, NO skirt; ROW 1 CELL 4: pelvis/hip clothing bridge with fully covering black shorts/under-dress and short gold-trimmed waist drapery, no legs and no long skirt. ROW 2 CELL 1: screen-left UPPER ARM from rounded shoulder through black puff sleeve to elbow, vertical downward, no forearm; ROW 2 CELL 2: screen-left FOREARM from elbow through black glove and white lace cuff to a curled gripping hand for sword, vertical downward, NO sword; ROW 2 CELL 3: screen-right UPPER ARM, matching separate upper segment, shoulder to elbow, vertical downward; ROW 2 CELL 4: screen-right FOREARM elbow through white lace cuff and black glove to relaxed hand, vertical downward. ROW 3 CELL 1: screen-left THIGH in ivory stocking with fine gold garter, hip overlap to knee, vertical, no lower leg; ROW 3 CELL 2: screen-left SHIN from knee overlap to ankle including elegant black shoe, full isolated lower-leg segment, vertical; ROW 3 CELL 3: screen-right THIGH matching ivory stocking and gold garter, hip to knee, vertical; ROW 3 CELL 4: screen-right SHIN matching knee-to-ankle segment including black shoe, vertical. ROW 4 CELL 1: screen-left long black-gold embroidered skirt panel, complete cloth root at top to ornate flowing hem below, no body; ROW 4 CELL 2: screen-right matching long black-gold embroidered skirt panel, no body; ROW 4 CELL 3: black hood/veil with gold border, full isolated hood-and-back-fabric layer that can be placed over the head, no head or hair inside it; ROW 4 CELL 4: complete straight ornate black-gold longsword, hilt top and blade tip bottom, no hand. Maintain exactly sixteen parts in these sixteen cell positions. Do not paint shadows beneath the floating pieces. Genuine transparent alpha, absolutely no painted checkerboard, white backdrop or dark backdrop. Crisp clean cutout edges and full interior color. Render every required piece completely, especially the upper joints hidden in the original reference. This is a production sprite assembly sheet, not a moodboard or character design sheet.
```

### 轻度战损

```text
Use case: precise-object-edit. This input is an existing 4 by 4 transparent sprite-parts atlas, exactly sixteen isolated parts. Make the LIGHT BATTLE-WORN APPEARANCE of the SAME ATLAS. Preserve the exact image dimensions, all sixteen cell locations, every part's scale, silhouette, joint coordinates and orientation. Do not rearrange, redraw, resize, replace or add parts. Keep the head, face, hair, skin, proportions and pose completely unchanged. The layout and transparent margins must remain precisely aligned for the same animation rig. Edit only the fabric and equipment surfaces: a few subtle ash smudges, fine scuffs on black cloth and gloves, a few scratched gold embroidery threads, very small frayed edges on skirt panels and veil, faint dusty stocking scuffs. Keep this mild: almost all clothing intact, chest and hips fully covered, no exposed anatomy, no blood, no injuries, no nudity. The sword remains identical in shape and size with only a few small surface scratches. No symbols, no text, no labels, no checkerboard, no grid. Maintain genuine transparent alpha; make no background. Retain the polished dark fantasy anime illustration quality and all identity details. This is a registered texture variant, not a new design or new drawing layout.
```

### 重度战损

```text
Use case: precise-object-edit. Create the HEAVY BATTLE-WORN TEXTURE VARIANT of this exact transparent 4x4 parts atlas. Keep the output size exactly 1254x1254. Keep all sixteen parts in exactly the same cells, their poses, silhouettes, scale, position and joints precisely registered. Do not rearrange or rotate any part. Keep the entire head, face, eyes, hairstyle, back-hair shape and all skin completely unchanged. Preserve the straight sword shape. Edit the CLOTH AND EQUIPMENT SURFACES ONLY so damage is visibly stronger than mild wear: broad grey ash and dust marks on the corset, scratched and missing gold embroidery threads, worn seams, several small tears in the OUTER black cloth revealing darker opaque lining underneath, moderately frayed skirt and veil hems, scuffed stocking fabric and shoes, scrapes on glove fabric and the sword's metal finish. On the lower skirt panels, create a few clear ragged notches at the hem while maintaining overall panel size and joint roots. Chest and hips MUST remain fully covered with intact opaque lining; no revealing torn neckline, no exposed breasts, no nudity, no blood, no wounds. This is clothing wear from battle, not injury or erotic content. Retain the original elegant fitted black-and-gold design and the high-quality anime paint. Do not add loose debris, detached fragments, sparks, smoke or scenery. No words, numbers, labels, border or grid. Preserve genuine clean transparency everywhere outside the sixteen pieces. Avoid red or magenta contamination around alpha edges. Everything except fabric wear and equipment scuffs must remain the same.
```

