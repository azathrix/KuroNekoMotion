// The file format stores equally spaced samples. Keep their exact count and
// values until the user edits a point. A drag is one transaction on release.
export function lifeValues(text,alpha){
  return text.trim()?text.trim().split(/[\s,，]+/).map(Number):Array.from({length:9},(_,i)=>alpha?(1-i/8)**2:i/8);
}
export function bindLifeCurve(input,min=0,max=1){
  const label=input.closest?.('label');
  if(!label)return;
  const chart=document.createElement('div'),initial=input.value;
  const values=initial||!input.dataset.particleLife?lifeValues(initial,input.dataset.life==='alphaCurve'):
    Array(9).fill(['intensity','color'].includes(input.dataset.particleLife)?1:0);
  const name=label.querySelector('span').textContent;
  chart.className='fx-life-curve';
  chart.tabIndex=0;
  chart.title='横轴为粒子寿命 0–100% · 拖动调整 · Esc 取消 · 留空数值恢复默认';
  chart.setAttribute('aria-label',name+'生命周期曲线');
  chart.innerHTML='<svg viewBox="0 0 100 100" preserveAspectRatio="none"><polyline/></svg>'+values.map(()=>'<i></i>').join('')+'<output></output>';
  label.after(chart);
  const dots=[...chart.querySelectorAll('i')],tip=chart.querySelector('output');
  function paint(){
    const points=values.map((v,i)=>{
      const x=100*i/(values.length-1),y=(max-v)/(max-min)*100;
      dots[i].style.left=x+'%';dots[i].style.top=y+'%';
      return x+','+y;
    });
    chart.querySelector('polyline').setAttribute('points',points.join(' '));
  }
  paint();
  let drag=null;
  function move(e){
    if(drag?.id!==e.pointerId)return;
    const {top,height}=chart.getBoundingClientRect(),i=drag.index;
    const v=Math.min(max,Math.max(min,Math.round((max-(e.clientY-top)/height*(max-min))*1000)/1000));
    values[i]=v;input.value=values.join(' ');
    tip.textContent=Math.round(100*i/(values.length-1))+'% · '+v;
    paint();
  }
  function finish(cancel){
    if(!drag)return;
    const {id,index,before}=drag;drag=null;
    if(chart.hasPointerCapture(id))chart.releasePointerCapture(id);
    tip.textContent='';
    if(cancel||before===values[index]){values[index]=before;input.value=initial;paint();}
    else input.dispatchEvent(new Event('change',{bubbles:true}));
  }
  chart.onpointerdown=e=>{
    if(e.button!==0||drag||input.disabled)return;
    e.preventDefault();chart.focus({preventScroll:true});
    const {left,width}=chart.getBoundingClientRect();
    const index=Math.max(0,Math.min(values.length-1,Math.round((e.clientX-left)/width*(values.length-1))));
    drag={index,before:values[index],id:e.pointerId};chart.setPointerCapture(e.pointerId);move(e);
  };
  chart.onpointermove=move;
  chart.onpointerup=e=>{if(drag?.id===e.pointerId){move(e);finish(false);}};
  chart.onlostpointercapture=chart.onpointercancel=chart.onblur=()=>finish(true);
  chart.onkeydown=e=>{if(e.key==='Escape'&&drag){e.stopPropagation();e.preventDefault();finish(true);}};
}
