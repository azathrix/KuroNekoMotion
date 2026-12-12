# 参与 KuroNeko Motion 的开发

遇到问题时，建议用空项目或随附示例复现。注明编辑器版本、浏览器或 Windows 系统版本、缩放比例和具体操作。拖放问题请同时写明当前标签、拖动对象与落点。如果需要附文件，可用简单色块替换私人素材，导出单个可编辑场景。

## 本地开发

```sh
npm ci
npm run dev
```

打开终端打印的地址。`dist/` 存放实际编辑器源文件，直接修改后刷新页面。工程按来源存储，切换 `localhost`、`127.0.0.1` 或端口会看到独立的本地项目列表。`desktop/electron/` 存放桌面入口与打包配置。修改 `dist/assets/app-icon.svg` 或 `dist/assets/wordmark.svg` 后，用 `npm run icons` 更新 PNG、Windows ICO 和仓库首页的组合标志。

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
```

脚本使用临时浏览器上下文，模拟桌面启动页。它通过 Chromium 文件拖放接口传入真实 PNG，检查待保存贴图、放置、撤销、重做、重载、节点树和目录移动。可传入 `--url http://127.0.0.1:3126/` 指定其他端口。Windows 文件管理器到桌面应用的系统手势另行手动验收。

请排除本地工程备份、生成的可执行文件和服务凭据。涉及私有数据或安全问题时，请勿把原始工程或密钥发到公开 Issue。
