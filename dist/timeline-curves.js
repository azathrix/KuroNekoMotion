// Compare only the authored inputs used by one channel. Other channels can
// change in the same undo snapshot without invalidating this curve.
export function curveSignature(animation,keys,field,kind){
  const split=kind==='transform'&&keys.some(key=>key.channels);
  const parts=[kind,animation.duration,Boolean(animation.loop),Boolean(animation.meshMotion),split];
  for(const key of keys){
    if(split&&key.channels&&!key.channels.includes(field))continue;
    parts.push(key.time,kind==='transform'?key[field]:key.value,key.easing??'linear',key.curve?.join(',')??'');
    if(kind==='transform')parts.push(key.fieldEasing?.[field]?.easing??'',key.fieldEasing?.[field]?.curve?.join(',')??'');
  }
  return parts.join('/');
}

export function createCurveCache(maxPoints=90000){
  const tracks=new Map();
  let context=null,generation=0,total=0;
  return {
    begin(doc,clip,revision){
      if(!context||context.doc!==doc||context.clip!==clip||context.revision!==revision){
        context={doc,clip,revision};generation++;
      }
      return context;
    },
    clear(){tracks.clear();total=0;context=null;},
    get(id,dependent,signature,calculate){
      const entry=tracks.get(id);
      if(entry?.generation===generation){
        tracks.delete(id);tracks.set(id,entry);
        return entry.value;
      }
      const fingerprint=dependent?null:signature();
      tracks.delete(id);
      if(entry)total-=entry.value.points.length;
      // Linked and IK poses can depend on other tracks or scene resources.
      const value=entry&&!dependent&&entry.fingerprint===fingerprint?entry.value:{points:calculate()};
      while(tracks.size&&(tracks.size>=96||total+value.points.length>maxPoints)){
        const oldest=tracks.keys().next().value;
        total-=tracks.get(oldest).value.points.length;tracks.delete(oldest);
      }
      total+=value.points.length;
      tracks.set(id,{generation,fingerprint,value});
      return value;
    }
  };
}
