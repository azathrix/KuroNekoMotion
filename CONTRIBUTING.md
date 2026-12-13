# 参与 KuroNeko Motion 的开发

遇到问题时，建议用空项目或随附示例复现。注明编辑器版本、浏览器或 Windows 系统版本、缩放比例和具体操作。拖放问题请同时写明当前标签、拖动对象与落点。如果需要附文件，可用简单色块替换私人素材，导出单个可编辑场景。

## 本地开发

```sh
npm ci
npm run dev
```

打开终端打印的地址。`dist/` 存放实际编辑器源文件，直接修改后刷新页面。网页工程按来源存储，切换 `localhost`、`127.0.0.1` 或端口会看到独立的项目列表。`npm run desktop:dev` 运行桌面版，工程保存在用户选择的目录。`desktop/electron/` 存放桌面入口与打包配置。修改 `dist/assets/app-icon.svg` 或 `dist/assets/wordmark.svg` 后，用 `npm run icons` 更新 PNG、Windows ICO 和仓库首页的组合标志。

功能更新先按[版本规则](docs/VERSIONING.md)确定级别，在 `dist/releases.js` 记录改动和兼容范围，运行 `npm run version:sync`。提交时一并包含更新记录、包清单、锁文件和界面版本。

## 验证改动

```sh
npm run check
npm test
```

有 Godot 4.7 时，将 `GODOT_BIN` 指向可执行文件，或将 `godot` 放入 PATH。测试输出会列出跳过的原生检查。修改播放器时请同步 `runtime/godot/` 和 `dist/runtime/godot/`。

界面改动请实际操作涉及的流程。场景和资源改动可按[发布前验证步骤](docs/PREVIEW.md)检查拖放、取消、保存和重开。回归测试放在 `tests/`，可复现的工具放在 `scripts/`。提交说明中标明改动目的、验证结果和已知限制。

在独立的 Python 环境中可选装 Playwright。运行 `npm run dev` 后，在另一个终端执行以下命令。如果使用系统里已有的 Edge，可省略安装 Chromium，并给检查脚本传入 `--channel msedge`。

```sh
python -m pip install playwright
python -m playwright install chromium
python scripts/check-drag.py
python scripts/check-motion.py
python scripts/moonbell/check.py
```

这些脚本使用独立的临时浏览器环境。可传入 `--url http://127.0.0.1:3126/` 指定其他端口。

- `check-drag.py` 通过 Chromium 文件拖放接口传入真实 PNG，检查待保存贴图、放置、撤销、重做、重载和目录移动。随后取消一次根节点导出，把子分支拖入资源库，放置两次，编辑源场景并重新打开项目，检查两个实例的更新、各自的位置与 Clip。
- `check-motion.py` 分别从模拟桌面启动页和网页角色示例开始。它记录标签动画的开始和结束事件，检查键盘焦点、重排、取消拖动、窗口停靠和最大化、检查器保存、播放头跟随、场景树恢复及断网重载。覆盖 1440 和 1024 像素宽度，并模拟不同设备像素比和减少动态效果。
- `moonbell/check.py` 检查月铃的取景、阶段跳转、单招和连击事件、编辑后重新导出、撤销重做及离线导出。下载的文件保存在 `release/moonbell-check/`。修改示例后按[月铃指南](docs/MOONBELL.md)同步脚本、图集和动作文件。

Windows 版可用 `node scripts/check-projects.cjs` 检查新建工程、目录选择、示例、旧版文件拖入、带引用的备份导入与重启恢复。脚本需要 Node 版 `playwright`，也可用 `PLAYWRIGHT_PACKAGE` 指向已安装的模块。默认启动开发版，用 `KURO_EXE` 指定 `win-unpacked/KuroNekoMotion.exe` 可检查打包版。测试使用独立的临时用户目录，文件选择器由脚本指定路径。

Windows 文件管理器的拖放手势、中文输入法候选窗和多屏缩放仍需在实际设备上验收。

请排除本地工程备份、生成的可执行文件和服务凭据。涉及私有数据或安全问题时，请勿把原始工程或密钥发到公开 Issue。
