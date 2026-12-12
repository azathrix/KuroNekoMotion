import {newAsset,addNode,addImageNode,nodeOf} from '../../dist/asset-model.js';
import {makeSkin} from '../../dist/skin-weights.js';

export const SETUP_PIXEL='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

export function setupFixture(){
  const p=newAsset('scene','Setup transform parity',640,480,undefined,{rootKind:'group'});
  nodeOf(p,'root').setupTransform={x:15,y:-9,rotation:8,sx:1.2,sy:.85};
  addNode(p,'group','root','Cloth group','branch',200,220).setupTransform={x:30,y:25,rotation:24,sx:1.3,sy:.7};
  addNode(p,'bone','branch','Inner bone','inside',190,210);
  addNode(p,'bone','root','External bone','outside',410,220).setupTransform={x:-7,y:4,rotation:-9,sx:.8,sy:1.15};
  const art=addImageNode(p,'branch',{src:SETUP_PIXEL,width:1,height:1,name:'Cross-branch weighted cloth'},210,220,1);
  art.setupTransform={x:12,y:-5,rotation:-17,sx:.9,sy:1.3};
  const layer=p.layers.at(-1);layer.id='cloth';layer.x=176;layer.y=177;layer.width=68;layer.height=86;layer.rotation=13;
  layer.skin=makeSkin(layer,3,2);
  layer.skin.weights=layer.skin.weights.map((_row,i)=>[{bone:'inside',weight:.2+i*.04},{bone:'outside',weight:.8-i*.04}]);
  const rigid=addImageNode(p,'branch',{src:SETUP_PIXEL,width:1,height:1,name:'Rigid image'},250,210,1);
  const rigidLayer=p.layers.at(-1);rigidLayer.id='rigid';rigidLayer.x=235;rigidLayer.y=185;rigidLayer.width=30;rigidLayer.height=50;
  addNode(p,'anchor','inside','Socket','socket',240,190).setupTransform={x:3,y:-2,rotation:7,sx:1.1,sy:.9};
  const emitter=addNode(p,'emitter','branch','Sparks','sparks',230,210);
  emitter.setupTransform={x:-5,y:8,rotation:31,sx:.7,sy:1.3};
  p.animations[0]={id:'idle',name:'Setup / animation composition',duration:2,loop:false,events:[],
    tracks:{
      root:[{time:0,rotation:-6,x:0,y:0,sx:.95,sy:1.1},{time:2,rotation:12,x:8,y:-3,sx:1.1,sy:.9}],
      branch:[{time:0,rotation:14,x:3,y:5},{time:2,rotation:-22,x:-7,y:10}],
      inside:[{time:0,rotation:-11,x:1,y:2},{time:2,rotation:25,x:8,y:4}],
      outside:[{time:0,rotation:4,x:-3,y:0},{time:2,rotation:-19,x:5,y:-9}],
      [art.id]:[{time:0,rotation:6,x:2,y:1},{time:2,rotation:-7,x:4,y:3}],
      [rigid.id]:[{time:0,rotation:0},{time:2,rotation:18}],
      socket:[{time:0,rotation:3},{time:2,rotation:-9,x:2,y:4}]
    },effects:{sparks:[{start:0,end:1.3,cutoff:2}]}};
  return p;
}
