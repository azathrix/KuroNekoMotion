# 制作工具与验收步骤

## 0.40.0　百轨时间轴和离屏客户端

在 Windows 上运行 `node scripts/check-projects.cjs` 或 `node scripts/check-timeline-desktop.cjs`。脚本需要 Playwright，可以通过 `PLAYWRIGHT_PACKAGE` 指定安装目录。设置 `KURO_EXE` 可指定解包后的 `KuroNekoMotion.exe`。脚本以 `--kuro-headless` 运行 Electron 离屏渲染，用独立的 `--user-data-dir` 保留测试工程并在结束时关闭。测试会检查窗口隐藏、没有取得焦点和离屏渲染状态。文件选择由测试驱动，仍会写入临时目录。普通启动照常显示窗口。

便携版支持 `--smoke-launcher`、`--smoke-test` 和 `--smoke-report=报告文件的绝对路径`。前两项分别自动新建空工程或保存示例，输出结果后退出。Godot 播放器可用 `--headless` 检查。离屏测试覆盖内容和交互，桌面焦点切换、真实文件对话框、GPU 显示延时需另行核对。

百轨复验可在两个场景间来回切换，滚动到末行、按空格播放、拖动选键并撤销，重开后检查固定行和折叠状态。时间轴将切换场景时的滚动复位移到新行生成后，按视口刷新播放线。节点树整体变化时批量插入，局部变化仍保留可复用的行。
