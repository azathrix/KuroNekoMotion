import {editMotion,readMotion} from './motion-commands.js';

const labels={
  set_key:'设置关键帧',set_pose:'调整姿势',set_curve:'修改曲线',
  set_attachment:'设置图片关键帧',set_weight:'调整权重',set_deform:'调整网格形变'
};

// The renderer owns the edit history. While previewing uncommitted changes,
// persistence continues to see the initial scene, even on visibility changes.
export function createMotionSession(host,api){
  let enabled=false,changing=false,transaction=null;

  function end(commit){
    if(!transaction)throw Error('当前没有 MCP 事务。');
    const {before,label,time}=transaction;
    transaction=null;
    const changed=commit&&api.scene()!==before;
    if(!commit)api.replace(before,time);
    api.lock(false);
    if(changed)api.record(label,before,time);
    else api.refresh();
    return {committed:changed};
  }

  async function toggle(){
    if(changing)return;
    changing=true;
    try{
      if(enabled&&transaction)end(false);
      enabled=await host.setEnabled(!enabled);
      api.status(enabled);
    }finally{changing=false;}
  }

  async function handle({method,params={}}){
    if(!enabled||changing)throw Error('本机 MCP 未开启。');
    if(method==='rollback_transaction')return end(false);
    const {clip,options}=api.context();
    const {fps,time}=options;
    const before=api.scene();
    if(method==='begin_transaction'){
      if(transaction)throw Error('已有 MCP 事务。');
      transaction={before,time,label:'MCP · '+(params.label?.trim().slice(0,80)||'调整动画')};
      api.lock(true);
      return {active:true};
    }
    if(method==='commit_transaction')return end(true);
    if(method==='undo'||method==='redo'){
      if(transaction)throw Error('请先提交或回滚 MCP 事务。');
      return api.undo(method==='redo');
    }
    if(method==='seek'||method==='play_range'){
      const start=method==='seek'?params.frame:params.start;
      const end=method==='seek'?start:params.end;
      if(![start,end].every(f=>Number.isSafeInteger(f)&&f>=0&&f/fps<=clip.duration+1e-8)
          ||method==='play_range'&&end<=start)throw Error('请检查帧号和播放范围。');
      api.seek(start/fps,method==='play_range'?end/fps:null);
      return {frame:start,playing:method==='play_range'};
    }
    if(Object.hasOwn(labels,method)){
      const next=editMotion(before,clip.id,method,params,options);
      const target=params.frame===undefined?time:params.frame/fps;
      api.replace(next,Math.min(clip.duration,target));
      if(transaction)api.refresh();
      else api.record('MCP · '+labels[method],before,time);
      return {animationId:clip.id,frame:Math.round(target*fps),pending:!!transaction};
    }
    return readMotion(before,clip.id,method,params,options);
  }

  host.onRequest(handle);
  return {
    get active(){return !!transaction;},
    get original(){return transaction?.before;},
    command:{id:'motion.mcp',group:'工具',section:2,keywords:'动画 MCP 本机连接',
      get label(){return enabled?'关闭本机 MCP':'开启本机 MCP';},run:toggle},
    cancel:()=>enabled&&toggle()
  };
}
