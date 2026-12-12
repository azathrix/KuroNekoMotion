# 许可与素材清单

KuroNeko Motion 的项目代码采用 [MIT 许可证](../LICENSE)，版权声明为 `Copyright (c) 2026 azathrix`。使用、修改或再分发代码时，请按许可证要求保留版权声明和许可全文。创作者自行导入的美术和制作的动画，权利归属取决于其来源和授权。

| 内容 | 文件位置 | 使用与分发说明 |
| --- | --- | --- |
| 项目代码、测试与文档 | `dist/` 的脚本和样式、`desktop/`、`scripts/`、`runtime/`、`tests/`、`docs/` | 遵循仓库根目录的 MIT 许可证 |
| 播放器与导出 | `runtime/godot/`、`dist/runtime/godot/`、生成的运行包 | 分发包含项目播放器代码的游戏或工具时，请保留 MIT 许可声明。纯图片和序列帧导出不含播放器代码 |
| 黑猫与字标 | `dist/assets/app-icon.svg`、`dist/assets/wordmark.svg`、`desktop/electron/icon.*`、`docs/preview/logo.png` | 两份矢量图是应用标识的源文件。`npm run icons` 生成桌面图标和组合标志。MIT 许可证不授予商标权 |
| 角色、场景和演示文件 | `dist/assets/hero.png`、`dist/assets/layered/`、`dist/assets/night/`、`dist/previews/` | 参阅[历史素材生成记录](ASSET_GENERATION.md)。核实原画、参考素材和生成结果的再分发与修改权限。生成记录本身无法证明这些权利 |
| 月铃 · 枫庭连舞 | `art/moonbell/`、`dist/assets/moonbell/`、`examples/moonbell/`、`docs/preview/moonbell*.webp` | 角色、灯灵和庭院用 GPT Image 2 生成。`scripts/moonbell/` 处理画格、绘制光效和绸带并编排关键帧。铃声及气流声由 `sound.gd` 合成。[生成说明](MOONBELL.md) |
| 风铃 · 云上引风 | `art/windbell/`、`dist/assets/windbell/`、`examples/windbell/`、`docs/preview/windbell*.webp` | 以月铃的澪为参考，用 Nano Banana 3 拆分和补绘部件，云台背景用 GPT Image 2 生成。`scripts/windbell/` 处理透明边缘、关节和轴心，生成图集、蒙皮、风纹及动作。铃声和风声由 `demo.gd` 合成。[生成说明](WINDBELL.md) |
| 内嵌与派生素材 | `examples/`、`dist/assets/**/project.json`、测试夹具、文档截图和视频 | 部分 JSON 内嵌图片。若需替换角色，需一并更新示例、导出文件、预览与截图，再跑回归 |
| 第三方组件 | `package-lock.json`、Electron 解包目录下的 `LICENSE.electron.txt` 和 `LICENSES.chromium.html` | 保留第三方原许可与通知。核对发布的二进制包及配套声明，单独记录外部依赖 |

## 示例美术

示例角色、场景、内嵌贴图及其衍生截图的单独复用和再分发权限尚待确认。将示例用于对外作品前，请核实相关授权或换用自己的素材。
