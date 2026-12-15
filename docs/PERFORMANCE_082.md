# 0.82.x 大工程操作复测

用隔离工程副本和同一版 Electron 运行。旧版和候选版均使用这批脚本，测试不会覆盖原目录。Playwright 通过 PLAYWRIGHT_PACKAGE 指定本机安装位置。KURO_SOURCE 指向待测源码快照，KURO_TEST_DIR 指向已存在的独立输出目录。每组窗口默认各 10 次，KURO_RUNS 可用于单独诊断。窗口以 --kuro-headless 离屏运行。

| 命令 | 核对内容 |
| --- | --- |
| `node scripts/check-timeline-desktop.cjs --benchmark` | 百轨导入、改键、撤销、保存、切回、重开。每档窗口输出一份 JSON |
| `node scripts/check-wardrobe-desktop.cjs` | 设置 KURO_WARDROBE_SOURCE、KURO_WARDROBE_CLIP、KURO_WARDROBE_NODE。两标签共 33 个动作，改旋转到 11° 后撤销，切回再改到 15° 和 21°，验证只有目标文件变化。重开后立即切到另一标签 |
| `node scripts/perf82-effects.cjs` | 流光、沉月、刀光与粒子及多层组合。前进、倒拖和暂停，检查相同接触时刻的画面哈希与活跃粒子、拖尾数。用同一画布尺寸与采样质量 |
| `node scripts/perf82-memory.cjs` | 同一进程连续 30 轮改键、撤销、保存、预览和关闭，回收后对比最后两组各 10 轮的中位数。工作集按进程相加，可能重复包含共享页 |
| `node scripts/perf82-report.mjs experiment.json report.json` | 读取以下清单并生成包含每次采样、正常波动和差异定位的报告。输出路径需为空。退出码 2 表示发现退化，3 表示无可比数据 |

清单中的 files 按 timeline、wardrobe、effects 分组，各含 baseline、control、candidate 三个文件路径数组，相对清单所在目录。前两组都是原版重复对照。缺样本或环境不同单独标出。示例可参阅 tests/perf82-report.test.mjs。总耗时看中位数，最长帧间隔看各组最大值。按同版本两次的差和中位绝对偏差估算波动，不把波动内的差异当成改善。kuro.parse 包含在读取内，绘制子项可能彼此包含，不宜直接累加。

## 手动复验

- 在衣装工程重开后直接进入动作搜索、动作对照、骨骼同步和联合预览。检查另一个标签的名称、事件、时长。改一个旋转键后跨标签撤销和重做，保存后核查其他动作与外部引用。
- 放大时间轴并滚动到中间，切到另一个文档再切回。核对当前动作、缩放、滚动、固定轨、焦点及选择。混合键拖到边缘后按 Esc 或移出窗口取消，再用鼠标拖动并松开，核对整组吸附。
- 在「角色与特效联合预览」检查接触前后、连续八击、第三击中止和回收。真实显卡帧耗及跨机表现需另测。
