# 许可与素材清单

当前是本地候选包。项目尚未选定公开许可证。以下清单用于确认授权范围，不授予代码、商标或示例素材的使用权。

| 内容 | 文件位置 | 发布前需要确认 |
| --- | --- | --- |
| 自有代码、测试与文档 | `dist/` 的脚本和样式、`desktop/`、`scripts/`、`runtime/`、`tests/`、`docs/` | 确认旧版本代码和贡献的授权主体。建议对有权许可的代码使用 MIT，并在根目录写明版权主体、年份和许可全文 |
| 运行时与导出 | `runtime/godot/`、`dist/runtime/godot/`、生成的运行包 | 明确开发者在商业游戏中再分发播放器所需保留的许可声明，区分用户自己制作的作品和随包代码 |
| 帧羽标志 | `dist/assets/app-icon.svg`、`desktop/electron/icon.*` | 图标由同一份手绘矢量路径生成。确认品牌命名和可复用范围，另列品牌使用说明 |
| 角色、场景和演示文件 | `dist/assets/hero.png`、`dist/assets/layered/`、`dist/assets/night/`、`dist/previews/` | 参阅[历史素材生成记录](ASSET_GENERATION.md)。核实原画、参考素材和生成结果的再分发与修改权限。生成记录本身无法证明这些权利 |
| 内嵌与派生素材 | `examples/`、`dist/assets/**/project.json`、测试夹具、文档截图和视频 | 部分 JSON 内嵌图片。若需替换角色，需一并更新示例、导出文件、预览与截图，再跑回归 |
| 第三方组件 | `package-lock.json`、Electron 解包目录下的 `LICENSE.electron.txt` 和 `LICENSES.chromium.html` | 保留第三方原许可与通知。核对发布的二进制包及配套声明，单独记录外部依赖 |

## 正式开源时

1. 确认代码权利人与适用范围。若采用 MIT，可使用 [OSI 公布的 MIT 文本](https://opensource.org/license/mit)，填写版权信息。示例美术的许可范围应单列。
2. 对每项素材明确可否随工具分发、可否修改及可否用在用户作品中。缺少再分发授权的内容在对外发布前替换或移除，检查从空配置启动和示例加载。
3. 同步仓库首页、根目录许可文件、包元数据、导出端说明与发布页，再从干净目录验证源码包和便携版。`private: true` 用来避免意外发布 npm 包，与 GitHub 仓库可见性无关。
