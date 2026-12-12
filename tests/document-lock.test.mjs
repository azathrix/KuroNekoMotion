import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentLock} from '../dist/document-lock.js';

function manager(){
  const held=new Set();let calls=0;
  return {get calls(){return calls;},async request(name,options,callback){
    calls++;assert.equal(options.ifAvailable,true);
    if(held.has(name))return callback(null);
    held.add(name);
    try{return await callback({name});}finally{held.delete(name);}
  }};
}

test('two open editor documents cannot both become the local writer',async()=>{
  const locks=manager(),first=createDocumentLock({locks}),second=createDocumentLock({locks});
  const granted=await Promise.all([first.acquire(),second.acquire()]);
  assert.deepEqual(granted,[true,false]);assert.equal(first.writable,true);assert.equal(second.writable,false);
  assert.equal(await first.acquire(),true);assert.equal(locks.calls,2,'the owner must not request another lock');
  first.dispose();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(await second.acquire(),true);assert.equal(first.writable,false);
  second.dispose();
});

test('duplicate startup requests reuse the same pending lock request',async()=>{
  let start,calls=0;
  const locks={request(name,options,callback){calls++;return new Promise(resolve=>{start=()=>resolve(callback({name}));});}};
  const editor=createDocumentLock({locks}),one=editor.acquire(),two=editor.acquire();
  assert.equal(calls,1);start();assert.deepEqual(await Promise.all([one,two]),[true,true]);editor.dispose();
});

test('a rejected lock request remains read only and reports the error',async()=>{
  const error=new Error('Locks disabled'),changes=[];
  const editor=createDocumentLock({locks:{request(){throw error;}},onChange:value=>changes.push(value)});
  assert.equal(await editor.acquire(),false);assert.equal(editor.writable,false);
  assert.equal(changes.at(-1).error,error);editor.dispose();
});

test('a closing document never becomes a late writer',async()=>{
  let start;
  const locks={request(name,options,callback){return new Promise(resolve=>{start=()=>resolve(callback({name}));});}};
  const editor=createDocumentLock({locks}),waiting=editor.acquire();editor.dispose();start();
  assert.equal(await waiting,false);assert.equal(editor.writable,false);assert.equal(await editor.acquire(),false);
});

test('browsers without Web Locks expose the missing capability explicitly',async()=>{
  const changes=[],editor=createDocumentLock({locks:{},onChange:value=>changes.push(value)});
  assert.equal(editor.supported,false);assert.equal(await editor.acquire(),true);
  assert.equal(changes.at(-1).supported,false);editor.dispose();
});
