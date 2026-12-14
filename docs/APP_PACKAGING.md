# 网页离线运行与 Windows 便携版

## GitHub 发布

面向正式仓库的发布使用 `v` 加三段版本号的标签。将已通过检查的发布提交同步到主分支，确认远端标签和版本不存在，再推送指向该提交的新标签。工作流按标签检出，验证包版本、检查与测试、Windows 打包、两种后台启动、源码包和哈希清单。全部通过才创建 GitHub Release。版本说明和文件名保持三段数字。标签推送会公开发布，需要明确授权。只做本地打包无需标签。

## 当前交付

静态网页编辑器和 Windows x64 便携版共用 `dist/` 下的编辑器。便携版通过 `app://atelier-motion` 载入本地文件，启动后先进入工程管理。Windows 版直接在所选路径创建工程，迁移时请复制含 `project.kuro` 和 `.kuro/` 的整个文件夹，或在目标工程导入完整备份。

本地构建名为 `KuroNekoMotion-<版本>-Portable.exe`，同时生成对应的 `KuroNekoMotion-<版本>-Changes.md`。本地构建未签名。请查看[版本规则](VERSIONING.md)、[验收范围](PREVIEW.md)和[许可清单](LICENSING.md)。

同目录附带 `CEL_WORKSHOP.md`、`IMAGE_KEYS.md`、`MCP_TOOLS.md` 和可独立启动的 `kuro-mcp.cjs`。只有使用 [MCP 客户端](MCP_TOOLS.md) 时才需要安装 Node.js。

`npm run package:source` 使用 Node 校验版本并由 Python 生成 `release/KuroNekoMotion-<版本>-Source.zip`。`--output` 可改输出路径，文件名须与当前版本一致。

## 1. 浏览器运行

```sh
npm run dev
```

该命令运行 `node dev-server.mjs`，无需安装 npm 依赖，支持 `--host` 和 `--port`。在浏览器中访问 `http://127.0.0.1:3000/`。

也可使用独立静态服务：

```sh
python3 -m http.server 3000 --directory dist
```

Windows Python Launcher 使用 `py -m http.server 3000 --directory dist`。

静态服务不执行模型推理。骨骼、分层绘制、图层蒙皮和动作求值在浏览器运行；在线创作通过用户配置的 Images Edits 或 Chat Completions 服务执行。当前没有内置代理、ComfyUI 工作流适配器或随程序安装的模型。

## 2. PWA 与离线边界

支持网页应用安装的浏览器可能提供“安装应用”入口；以目标浏览器实际提示为准。Service Worker 一般需要 HTTPS 或本机 localhost 等安全上下文；`file://` 不属于支持的打开方式。官方说明见 [MDN：Making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)。

网页的 Service Worker 使用 `atelier-motion-v<版本>` 缓存编辑器、更新记录、随附角色与场景素材、月铃和风铃交互导出模板以及 Godot 播放端资源。读取优先尝试网络，失败时回退缓存。资源获取、Service Worker 注册与缓存完成后可离线使用。桌面版直接从应用包读取这些文件。

| 内容 | 离线范围 |
| --- | --- |
| 编辑器与随附角色 | 对已成功缓存的资源使用本地副本 |
| 分层与网格求值、关键帧和缓动、外观切换、前后帧叠影 | 在本地 JavaScript 中执行 |
| 已保存工程 | 同一浏览器来源的 IndexedDB 可恢复；重要版本仍应下载便携 JSON |
| 尚未记录的姿势试摆 | 仅用于当前时间的临时预览，不进入自动保存或下载文件；需要保留时先按 K 记录 |
| 部件 PNG 导出 | 已加载的工程纹理可在本地裁切和打包 |
| Godot 运行包导出 | 需要角色素材和播放器资源都可访问或已缓存 |
| AI 图集重绘、战损生成、动作 AI | 需要可访问的模型服务；PWA 不会把云端模型装到本机 |
| 未应用的图像创作过程 | 仅当前页面会话内保留，刷新后不能视为已保存工程 |

浏览器站点数据可能被清理，缓存不等于跨设备同步或工程备份。正式分发仍应针对目标浏览器检查图标尺寸、安装入口、更新与离线启动；不能仅凭 manifest 宣称所有平台已完成安装认证。

## 3. Windows x64 便携版

在 Windows 上从项目根目录运行以下命令。已有依赖时可跳过 `npm ci`。

```powershell
npm ci
npm run desktop:build
```

完整构建使用 Node.js 22.12 及以上版本。`package.json` 的 `overrides` 将打包链中的 `tar` 7 和 `minimatch` 9、10 分别更新到 8.1.7 和 11.0.12。升级 electron-builder 时，检查上游版本能否移除这些覆盖项，然后重新验证锁文件安装和便携版。

2026-12-12 的 `npm audit` 结果还包括 [glob 的忽略规则问题](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)。该项影响使用带花括号的路径和绝对排除规则的构建。`@electron/asar` 和 `rimraf` 的旧版调用依赖回调接口，直接强制替换为新版 glob 会破坏接口。更新打包链时运行 `npm audit`、`npm ls glob`，并解包核对应用文件。`npm audit --omit=dev` 的统计范围不含 Electron 自身，不能用它证明桌面版没有风险。

`desktop/electron/electron-builder.json` 使用包清单中的版本号。已有与锁定版本匹配的 Electron ZIP 时，可将完整路径放入 `$electronZip`，运行 `npm run desktop:build -- "--config.electronDist=$electronZip"`。

需要保留旧版解包目录时，可单独指定输出目录。

```powershell
npm run desktop:build -- "--config.directories.output=release/kuroneko-build"
```

`app-builder-lib` 26.18.0 中，`portable.unpackDirName` 设为 `true` 会让 `NsisTarget.js` 省略 `UNPACK_DIR_NAME`，从而让 `portable.nsi` 使用每次启动独有的 `$PLUGINSDIR`。该版本的选项说明与实际条件相反。升级打包依赖后，建议同时运行 `--smoke-launcher` 和 `--smoke-test` 复核两次启动能否各自解压。两种模式均使用隐藏窗口和临时用户数据，可通过 `--smoke-report=<绝对路径>` 分别保存结果。常规启动保留应用单实例行为。

| 模块 | 保持的职责 |
| --- | --- |
| `engine.js`、`layered.js` | 动画求值、统一预设数据与模板 |
| 网页交互层 | 面板、编辑状态、预览和历史 |
| AI 控制器 | 请求协议、校验与候选；网络传输可交给适配层 |
| 原生适配层 | 文件与目录、受控本地服务、平台凭据 |
| Godot 播放端 | 消费导出数据，不依赖桌面编辑器 |

## 4. 后续移动端路线：Capacitor

可以用 Capacitor 包装静态前端，并通过平台插件适配文件、相册、分享和应用生命周期。当前没有 Capacitor 配置、Android／iOS 工程或原生移动安装包。

正式交付还需要触控编辑优化、大图与多图层内存评估、Canvas 性能、文件导出、签名和真实设备验证。响应式面板并不自动解决精确关节拖动、时间轴选帧或 蒙皮权重画笔的触控体验。

官方资料：[Capacitor 文档](https://capacitorjs.com/docs)。

## 5. 原生接口隔离建议

将平台差异集中在适配层，避免平台 SDK 调用进入骨骼求值代码。下列接口是**后续设计建议，不是当前已有 API**：

| 建议接口 | 浏览器对应实现 | 原生方向 |
| --- | --- | --- |
| `open_project()` | 文件选择器读取源工程 JSON | 原生文件对话框 |
| `save_project()` | IndexedDB 与便携 JSON 下载 | 选定路径写入、覆盖与备份 |
| `pick_images()` | 图片文件选择器 | 文件／相册选择器 |
| `export_assets()` | 部件 PNG 素材 ZIP | 目录写入或分享 |
| `export_runtime()` | Godot ZIP 下载 | 导出目录或系统分享 |
| `request_model()` | 浏览器 fetch，受 CORS 约束 | 原生网络或受控本地服务 |
| `store_credentials()` | 当前页面会话内存 | 平台凭据存储 |

浏览器与桌面共用 version 2、`renderMode: "layers"` 和单根节点的 `preset.type` 声明。支持导出的 Godot 包统一使用 `asset.motion.json`，同一个播放器处理骨骼、蒙皮、粒子与换皮。

## 6. 打包与制作能力的关系

桌面版和网页使用相同的导出能力检查。子场景 Clip、粒子与拖尾属性动画、动作部件切换可随可编辑工程保存。当前 Godot 播放器尚未接入这些功能，详情见[使用指南](USER_GUIDE.md)。

优先检查一套分层角色在编辑器、便携源工程、部件导出和 Godot 播放端之间的一致性，再扩展原生分发。桌面或手机安装包改变运行与文件访问方式，不替代素材质量和动作检查。
