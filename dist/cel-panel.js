import {motions} from './cel-frames.js';

const num=(id,label,value,min=0,max=2048)=>`<label>${label}<input id="cel-${id}" type="number" value="${value}" min="${min}" max="${max}"></label>`;
const file=(id,label,multiple='')=>`<label class="cel-file">${label}<input id="cel-${id}" type="file" accept=".png,image/png" ${multiple}></label>`;
const check=(id,label,on=false)=>`<label class="cel-check"><input id="cel-${id}" type="checkbox" ${on?'checked':''}>${label}</label>`;
const secret=(id,name)=>`<div class="cel-row"><label>${name}<input type="password" id="cel-${id}" maxlength="1024" autocomplete="off" placeholder="不显示已存密钥"></label>
  <button id="cel-${id}-save">保存</button><button id="cel-${id}-clear">清除</button></div>`;

export const panel=`<div id="celWorkshop">
  <aside>
    <h3>动作设计</h3>
    <div class="cel-row">
      <label>用途<select id="cel-kind"><option value="character">角色整套动画（先不分层）</option><option value="effect">独立特效（刀光/爆炸/法术）</option></select></label>
      <label>角色/特效名<input id="cel-character" maxlength="60" placeholder="角色或特效名"></label>
    </div>
    <div class="cel-row">
      <label>动作<select id="cel-motion">${Object.entries(motions).map(([id,[name]])=>`<option value="${id}">${name}</option>`).join('')}</select></label>
      <label class="cel-file">导入角色档案<input id="cel-profile" type="file" accept=".json,application/json"></label>
    </div>
    <small id="cel-profile-note"></small>
    <label>生成方式<select id="cel-model">
      <option value="workflow">外置 ComfyUI 工作流（热刷新）</option>
      <option value="h3">H3 · 内置本地</option><option value="wan3">Wan 3 · GRSai</option>
      <option value="seedance">Seedance 2.5 · EVA</option><option value="art">GPT Image 2.6 · GRSai 原画</option>
    </select></label>
    <div id="cel-workflow-box" hidden>
      <div class="cel-row">
        <label>外置模板<select id="cel-workflow-select"><option value="">加载中…</option></select></label>
        <button id="cel-workflow-refresh" type="button">刷新模板</button>
      </div>
      <div id="cel-workflow-slots"></div>
      <small id="cel-workflow-diag"></small>
    </div>
    <small id="cel-hint"></small>
    <div id="cel-plates">
      <div class="cel-row">
        <label>输入板<select id="cel-dim"></select></label>
        <label id="cel-length">帧数 · 24 fps<select id="cel-frames">${[22,39,56,73,90,107,124].map(n=>`<option ${n===39?'selected':''}>${n}</option>`).join('')}</select></label>
      </div>
      <div class="cel-row">${file('first','首帧 PNG')}<label>收尾<select id="cel-end"><option value="same">闭合首帧</option><option value="own">独立尾帧</option><option value="no">仅用首帧</option></select></label></div>
      <div id="cel-last-row" hidden>${file('last','尾帧 PNG')}</div>
      <details><summary>输入板定位与姿势参考</summary>
        <small>所有参考图按原像素摆放。位移从左上角起算，画幅不足时请先留白。</small>
        <div class="cel-row">${num('dx','平移 X',0,-2048)}${num('dy','平移 Y',0,-2048)}<button id="cel-board">检查首帧</button></div>
        <div id="cel-guides"><div class="cel-row">
          <label>H3 配方 JSON<input type="file" id="cel-recipe" accept=".json"></label>
          <label>配套 PNG<input type="file" id="cel-plates-import" accept=".png" multiple disabled></label>
        </div><div id="cel-poses"></div><button id="cel-guide">＋ 添加中间姿势</button></div>
      </details>
    </div>
    <label>生成提示词<textarea id="cel-prompt" rows="5" maxlength="10000" spellcheck="false"></textarea></label>
    <div class="cel-row"><button id="cel-template">恢复模板</button><button id="cel-plan">用 Codex 写分镜</button></div>
    <small>点击写分镜会通过本机 CLI 发送表单文字，不传参考图。建议可修改。</small>
    <div id="cel-advice" hidden><p></p><button id="cel-use">采用建议提示词</button></div>
    <details id="cel-config"><summary>连接与密钥</summary>
      <small id="cel-environment">正在检查本机环境…</small>
      <div class="cel-row">${num('port','ComfyUI 端口',18826,1,65535)}<button id="cel-probe">检测本地 H3</button></div>
      <small id="cel-server"></small>
      ${secret('grsai','GRSai') }${secret('eva','EVA')}
      <small>密钥用系统加密保存在此电脑。清除后回退到 GrsaiKey / EvaKey 环境变量。</small>
    </details>
    <div class="cel-row cel-submit"><label id="cel-seed-wrap">种子<input type="number" id="cel-seed" min="0" max="2147483647" value="321106"></label><button id="cel-send" class="cel-main">本地生成</button></div>
  </aside>
  <section>
    <div class="cel-row cel-library"><select id="cel-library" aria-label="本地生成记录"><option value="">生成记录</option></select>
      <button id="cel-poll">取回结果</button><button id="cel-open">目录</button>
      <select id="cel-candidate-state" aria-label="候选状态" disabled>
        <option value="pending">待选</option><option value="backup">备选</option>
        <option value="reference">仅作参考</option><option value="adopted">采用</option><option value="discarded">淘汰</option>
      </select>
      <button id="cel-cleanup" type="button">清理淘汰</button>
      <button id="cel-load">导入 PNG 序列</button><input type="file" hidden id="cel-sequence" multiple accept=".png,image/png"></div>
    <div id="cel-stage">
      <canvas id="cel-screen" hidden></canvas>
      <div id="cel-empty"><strong>从一张原画或一段动作开始</strong><span>选择首帧制作动作，或直接导入已有 PNG 序列。</span><span>在画面上单击可标记固定脚底。</span></div>
      <span id="cel-badge" hidden></span><span id="cel-edge" hidden></span>
    </div>
    <div class="cel-row cel-transport" aria-label="原片回放">
      <button id="cel-play">播放</button><button id="cel-prev" title="前一帧">‹</button><button id="cel-next" title="后一帧">›</button>
      <input id="cel-seek" type="range" min="0" max="0" value="0" aria-label="原片帧号">
      <output id="cel-frame">—</output><select id="cel-speed" aria-label="播放速度"><option value="1">原速</option><option value=".5">半速</option><option value=".25">¼ 速</option></select>
    </div>
    <div class="cel-row cel-key">
      ${check('key','色键')}<input type="color" id="cel-color" value="#17b58c" aria-label="输入板底色与色键">
      <input type="range" id="cel-threshold" min="0" max="160" value="56" title="色键容差" aria-label="色键容差">
      ${check('cross','脚底',true)}${check('onion','前帧叠影')}
      <select id="cel-background" aria-label="预览底色"><option value="grid">透明格</option><option value="dark">深底</option><option value="light">浅底</option></select>
      <button id="cel-pick">设为首帧</button>
    </div>
    <div class="cel-row cel-range">
      ${num('x','脚底/原点 X',370,0,4096)}${num('y','脚底/原点 Y',600,0,4096)}${num('fps','原帧率',24,1,60)}
      ${num('in','起帧',0)}${num('out','止帧',0)}${num('hit','接触帧','')}
      <button id="cel-mark">标记接触</button>
    </div>
    <div class="cel-row cel-events">
      ${num('recovery-hold','收势定格','')}<button id="cel-mark-hold" type="button">标记定格</button>
      ${num('loop-hold','保持循环','')}<button id="cel-mark-loop" type="button">标记保持</button>
      ${check('main-light','含随身主光',true)}
    </div>
    <div class="cel-row cel-scan">
      <label>排除原片帧<input id="cel-skip" placeholder="例如 3, 15-19" maxlength="300" spellcheck="false"></label>
      <button id="cel-scan">检查整段</button><select id="cel-flags" aria-label="定位异常源帧" disabled><option>扫查触边与空帧</option></select>
    </div>
    <details><summary>修帧与节奏</summary>
      <div class="cel-row"><input id="cel-replacement" type="file" accept="image/png" hidden>
        <button id="cel-replace">替换当前帧</button><button id="cel-revert">还原当前帧</button>${check('nextGhost','后帧叠影')}<button id="cel-resetFoot">重置脚底</button></div>
      <div class="cel-row"><label>原片帧号 = 停留帧数<input id="cel-holds" placeholder="3=2, 5-8=3" maxlength="600"></label><small id="cel-duration"></small></div>
    </details>
    <div class="cel-row cel-out">
      <label>动作名<input id="cel-title" maxlength="60" value="待机"></label>${check('loop','循环',true)}
      <button id="cel-zip">导出序列</button><button id="cel-append">追加动作</button><button class="cel-main" id="cel-create">新建角色</button>
    </div>
    <div id="cel-note" role="status">保留原始画幅和帧率。起止帧均包含，从 0 开始。</div>
  </section>
</div>`;
