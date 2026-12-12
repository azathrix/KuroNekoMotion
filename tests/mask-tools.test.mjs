import test from 'node:test';
import assert from 'node:assert/strict';
import {maskBounds,edge,segmentStroke,flood,parsePart,polygonMask,partMessages} from '../dist/mask-tools.js';
const rgba=Uint8Array.from([1,2,120,1,0,0,120,120,1,2,0,0],v=>v).reduce((a,v,i)=>{a.fill(v,4*i,4*i+3);a[i*4+3]=v?255:0;return a},new Uint8Array(48));
test('connected selection respects seed color, transparency and row boundaries',()=>{
 const get=(x,y,t,all)=>Array.from(flood(rgba,4,3,x,y,t,all)).join('');
 assert.equal(get(0,0,4,false),'110000000000');assert.equal(get(3,0,4,false),'000100000000');
 assert.equal(get(0,0,4,true),'111100110000');assert.equal(get(1,1,4,true),'000000000000');
});
test('continuous brush fills a long stroke and can erase at the edge',()=>{
 const m=new Uint8Array(800);segmentStroke(m,100,8,{x:0,y:4},{x:100,y:4},1,1);
 assert.equal(m.slice(400,500).every(Boolean),true);segmentStroke(m,100,8,{x:0,y:4},{x:0,y:4},3,0);assert.equal(m[400],0);assert.equal(m[499],1);
});
test('mask operations affect discrete pixels and exclude transparent bounds',()=>{
 const m=polygonMask([{x:1,y:1},{x:3,y:1},{x:3,y:3},{x:1,y:3}],4,3);
 assert.deepEqual(maskBounds(m,4,rgba),{x:1,y:1,width:2,height:2,count:2});
 assert.equal(edge(m,4,3,false).includes(1),false);assert.equal(edge(m,4,3,true).reduce((a,b)=>a+b),10);
});
test('model coordinates use the current layer and malformed suggestions are rejected',()=>{
 const p={outline:[[0,0],[500,0],[500,500],[0,500]],pivot:[200,400],tip:[500,500]};
 const r=parsePart(JSON.stringify(p),80,40);
 assert.equal(r.mask.reduce((a,b)=>a+b),800);assert.deepEqual(r.pivot,{x:16,y:16});
 for(const value of [{...p,outline:[]},{...p,pivot:[1001,90]},{...p,tip:[200,400]},null])assert.throws(()=>parsePart(JSON.stringify(value),80,40));
 const messages=partMessages('前发','data:image/png;base64,test');
 assert.equal(messages[1].content[1].image_url.url,'data:image/png;base64,test');
 assert.throws(()=>partMessages('','https://example.com/image'));
});
