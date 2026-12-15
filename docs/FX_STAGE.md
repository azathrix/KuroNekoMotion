# 角色与特效联合预览

通过编辑器工具菜单打开「角色与特效联合预览」。分别选择角色场景、角色动作、独立特效及其动作。特效使用自身的贴图、材质和时间轴。修改材质、种子、挂点或偏移只影响预览。保存预览配置可按工程恢复背景、机位、触点、种子与帧号，配置存于当前设备的本地数据库，不写入角色源帧。

在固定 1920 × 1080 取景下切换无附加、仅主体、完整金白和完整蓝白，对比同一接触帧。普通连击一直使用所选角色动作。分层统计显示当前及峰值用量。下载回放记录后，分别查看调度、绘制提交与浏览器帧间隔，GPU 耗时另需实机工具测量。

- 在画布拖触点或挂点。位置重叠时用「画布拖动目标」指定对象。选择「起播偏移」后横向拖动，或直接输入以 60 fps 计的帧数。默认将特效接触点对齐到角色事件。
- 固定触点用选定的世界位置。持续跟随继承挂点完整二维变换，包括非均匀缩放、旋转和镜像。锁定在事件时刻取世界变换。脱离在事件前跟随，事件后沿用该世界变换。粒子资产空间的出生位置与拖尾历史逐时采样。
- 预览时选择角色上的接触或脱离事件。真实的游戏调用可分别发出起播、接触、停发、清空指令。停发只截断新出生和新路径采样，已存在的粒子及余迹在自身寿命和原有截止窗内继续消退。
- 播放、暂停、单帧、变速和拖播放头共享一个演出时间轴。退出窗口或重开可清除当前预览的指令和实例。倒拖和单帧只采样画面。
- 用普通横扫样例的 `sweep` 动作运行事件样例。格挡和拼刀分别选用同一资源中的 `block` 和 `clash` 动作。第三击中止的时间为 0.54 秒，之后五个接触被取消。底部统计显示接触次数、累计峰值和回收数。

## Godot 4.7

复制同版本的 `fx_stage.gd` 和 `motion_player.gd`，加入一个 `AtelierFxStage` 节点。下例显示各指令的调用方式。所有时间以秒计。挂点供给函数应能采样指定演出时间的角色历史，回传世界空间的完整 `Transform2D`。游戏可从自己的动作时间表或缓存的角色姿势采样。

```gdscript
const SWEEP := "res://fx/sweep.motion.json"

func begin_attack(socket_at: Callable) -> void:
    var attached := $FxStage.start_fx(SWEEP, "sweep", {
        "mode": "follow", "anchor_at": socket_at
    })
    var afterimage := $FxStage.start_fx(SWEEP, "reverse", {
        "mode": "detach", "anchor_at": socket_at, "seed": 51
    })
    var impact := $FxStage.start_fx(SWEEP, "clash", {"mode": "locked"})
    # 游戏在接触事件时传入真实战场变换。
    $FxStage.contact(impact, Transform2D(0.0, Vector2(720, 430)))
    $FxStage.contact(afterimage)
    $FxStage.stop_emission(attached)
    # 跳过当前攻击时可立即清空指定实例。
    $FxStage.clear_instance(impact)
```

若导演预先知道事件时间，可在创建实例时传入 `contact_time`，由舞台直接采样该时间，即使更新跨过事件帧也能精确锁定或脱离。`mode = "fixed"` 配合 `world = Transform2D(...)` 可在已知战场位置提前起播。`fx_anchor` 接受导出场景中的命名 Anchor ID，对齐效果素材的绑定位置。

调用 `pause()`、`play()`、`seek_time(seconds)`、`step_frame()` 控制演出。设 `speed = 0.5` 可半速运行。若游戏自己驱动舞台时钟，可关闭该节点的 `_process`，逐次调用 `advance(delta)`。用 `reset()` 跳过并开始下一轮。预览历史有 256 条上限。回收池最多保留 16 个隐藏实例供同一资源复用。

用 `play_fixture("combo8", SWEEP, "sweep", Vector2(720, 430), {"seed": 51, "fx_anchor": "contact", "strike_clips": ["sweep", "diagonal", "reverse"]})` 重放八击，再试 `combo1`、`combo2`、`combo3`、`combo5`、`interrupt`、`counter` 和 `clash`。用 `get_cues()` 读取程序时间与触点，用 `get_instances()` 检查活跃实例，用 `peak_instances` 观察重叠。`visual_contact` 提供演出监测事件，跳转保持静默。真实受击、判定、伤害和牌序由游戏掌握。

## 复验

- PowerShell 设置 `$env:GODOT_BIN` 为 4.7.1 console 可执行文件后，运行 `node --test tests/fx-stage.test.mjs`。该命令在真实 Godot 下复测非均匀镜像跟随、跨帧脱离、世界余迹、停止发射、池回收与八个事件样例。另设 `$env:FX_STAGE_REPORT='1'` 可输出触点、实例峰值、回收结果和无头采样耗时。采样耗时用于检查调度和实例回收，实机渲染帧耗时另测。
- 本机 Python 环境提供 Playwright 时，运行 `python scripts/check-fx-stage.py` 可从实际工具菜单进入联合预览，使用无头 Edge 复测拖动、取消、换色、倒拖画面一致性及所有事件队列。
- 在浏览器中选定同一角色动作，先后切换两种特效材质，拖动三个目标，再换一个角色动作复用特效。跑完格挡反击、拼刀和中止样例，检查实例数归零。该操作不写入角色或特效文档。
