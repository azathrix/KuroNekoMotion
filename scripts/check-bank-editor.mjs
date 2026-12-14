// Exercise the installed addon in an isolated, headless Godot editor.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {bankProjectEntries} from '../dist/motion-bank.js';
import {exportRuntime} from '../dist/engine.js';
import {newAsset} from '../dist/asset-model.js';

const root=await mkdtemp(join(process.env.KURO_TEST_DIR||tmpdir(),'kuro-plugin-'));
const first=newAsset('generic','First',80,80,'',{rootKind:'group'});
first.appearances.alt={name:'临时',texture:null};
first.animations.push({...first.animations[0],id:'other',name:'第二个动作',events:[{name:'event',time:.1}]});
const scenes=['first','second'].map(id=>({id,runtime:exportRuntime({...first,id,name:id})}));
const project={format:'kuro-motion-collection',entry:'first',id:'pair',scenes};
const entries=await bankProjectEntries(project,path=>readFile(new URL('../dist/runtime/godot/'+path,import.meta.url),'utf8'));
const probe=`@tool
extends EditorPlugin

func _enter_tree():
 run.call_deferred()

func run():
 for i in 12: await get_tree().process_frame
 var actor = preload("res://addons/kuro_motion/bank_player.gd").new()
 add_child(actor)
 var events = []
 actor.animation_event.connect(func(n,_a,_t): events.append(n))
 EditorInterface.inspect_object(actor)
 for i in 10: await get_tree().process_frame
 var ui = EditorInterface.get_inspector().find_child('KuroBankPreview',true,false)
 assert(ui and ui.scenes.item_count==3 and ui.actions.item_count==2)
 assert(not actor.is_playing() and actor.current_asset=='first')
 assert(ui.looks.item_count==2)
 ui.looks.item_selected.emit(0)
 assert(actor.get_current_appearance()=='alt')
 ui.actions.item_selected.emit(1)
 ui.clock.value=.25
 assert(actor.current_action()=='other' and actor.get_current_time()==.25)
 ui.toggle.pressed.emit()
 assert(actor.is_playing())
 actor.seek_time(0)
 actor._advance(.2)
 assert(events.is_empty() and actor.get_current_time()>.1)
 ui.toggle.pressed.emit()
 ui.pin.pressed.emit()
 assert(actor.autoplay_animation=='other')
 ui.scenes.item_selected.emit(2)
 assert(actor.current_asset=='second' and not actor.is_playing() and events.is_empty())
 var undo=get_undo_redo()
 var history=undo.get_history_undo_redo(undo.get_object_history_id(actor))
 assert(history.undo() and actor.current_asset=='first')
 assert(history.undo() and actor.autoplay_animation=='idle')
 assert(history.redo() and actor.autoplay_animation=='other')
 assert(history.redo() and actor.current_asset=='second')
 var valid=actor.bank_path
 actor.bank_path='res://missing.json'
 assert(actor.reload_bank()!=OK and actor.bank_status().rejected)
 assert(actor.current_asset=='second' and not actor._get_configuration_warnings().is_empty())
 actor.bank_path=valid
 assert(actor.reload_bank()==OK and not actor.bank_status().rejected and actor._get_configuration_warnings().is_empty())
 EditorInterface.inspect_object(null)
 actor.queue_free()
 print('KURO_PLUGIN_OK')
 get_tree().quit()
`;
entries.push({name:'addons/check/plugin.gd',data:probe},{name:'addons/check/plugin.cfg',data:'[plugin]\nname="Smoke"\ndescription="Preview"\nauthor="test"\nversion="1"\nscript="plugin.gd"\n'});
try{
  for(let {name,data} of entries){
    if(name==='project.godot')data=data.replace('"res://addons/kuro_motion/plugin.cfg"','"res://addons/kuro_motion/plugin.cfg", "res://addons/check/plugin.cfg"');
    const file=join(root,name);await mkdir(dirname(file),{recursive:true});await writeFile(file,data);
  }
  const run=spawnSync(process.env.GODOT_BIN||'godot',['--headless','--path',root,'--editor','--quit-after','180'],{timeout:50000,encoding:'utf8',windowsHide:true});
  const log=run.stdout+'\n'+run.stderr;
  assert.equal(run.status,0,run.error?.message||log);
  assert.doesNotMatch(log,/SCRIPT ERROR|Parse Error|ERROR:/);
  assert.match(log,/KURO_PLUGIN_OK/);
  console.log('PASS Godot editor addon, selection, appearance, silent playback, default action, undo/redo and reload recovery');
}finally{await rm(root,{recursive:true,force:true,maxRetries:3});}
