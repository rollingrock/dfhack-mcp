import { checkIn, createExecutor, tools } from './tools.mjs';
import { dataRoot, gameDirectory, installation, problem, root, transport } from './transport.mjs';
import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from './stdio.mjs';
import { watch } from './watch.mjs';

const execute = createExecutor();
const [name='help', ...rest] = process.argv.slice(2);
const print = result => console.log(JSON.stringify(result,null,2));
const link = root.replaceAll('\\','/')+'/companion/link.lua';
const launcher = 'lua -f '+(link.includes(' ') ? JSON.stringify(link) : link);
const init = join(gameDirectory(),'dfhack-config','init','dfhack.fortress-companion.init');

function autostartStatus() {
  const file = lstatSync(init,{throwIfNoEntry:false});
  if (!file) return 'disabled';
  if (file.isFile() && readFileSync(init,'utf8')===launcher+'\n') return 'enabled';
  return 'conflict';
}

function autostart([action='status',...extra]) {
  if (!['enable','disable','status'].includes(action) || extra.length)
    throw problem('INVALID_ARGUMENT','Use autostart enable, disable or status.');
  const status=autostartStatus();
  if (action==='status') return {status,init,launcher};
  if (status==='conflict') throw problem('CONFLICT','Leaving an existing file untouched at '+init);
  if (action==='enable' && status==='disabled') {
    if (/[\x00-\x1f"#;]/.test(link)) throw problem('INVALID_PATH','Unsupported character in companion path.');
    if (!lstatSync(link).isFile()) throw problem('INVALID_PATH','Expected a local link.lua file.');
    mkdirSync(dataRoot,{recursive:true});
    writeFileSync(init,launcher+'\n',{flag:'wx'});
  } else if (action==='disable' && status==='enabled') {
    unlinkSync(init);
  }
  return {status:autostartStatus(),init,launcher};
}

try {
  if (name==='serve') await serve(tools,execute);
  else if (name==='help') {
    console.log('Fortress companion - player-visible observations only\nnode companion/index.mjs <name> [JSON object]\n');
    for (const tool of tools) console.log(tool.name.padEnd(15) + tool.description);
    console.log('\nAdditional commands: setup, autostart [enable|status|disable], doctor, watch [seconds], serve');
  } else if (name==='autostart') {
    print(autostart(rest));
  } else if (name==='setup') {
    mkdirSync(dataRoot,{recursive:true});
    const status=autostartStatus();
    console.log('DFHack autostart is '+status+'.');
    if (status==='disabled') console.log('For automatic startup run node companion/index.mjs autostart enable once.');
    if (status==='conflict') console.log('Check the existing file at '+init);
    console.log('For a manual start or refresh, open DFHack with Ctrl+Shift+D and enter this command.');
    console.log(launcher);
  } else if (name==='doctor') {
    print(transport()==='file' ? {transport:'file',folder:dataRoot} : {transport:'rpc',...installation()});
    print(await execute('observe'));
  } else if (name==='watch') {
    const controller = new AbortController();
    process.once('SIGINT',()=>controller.abort());
    await watch(()=>checkIn({automatic:true}), {signal:controller.signal,intervalSeconds:Number(rest[0]??60)});
  } else {
    const args=rest.length ? JSON.parse(rest.join(' ')) : {};
    print(await execute(name,args));
  }
} catch (error) {
  const offline = ['NOT_CONNECTED','NO_RUNNER','NO_CONFIG','TIMEOUT','RUNNER_ERROR'].includes(error.code);
  console.error(JSON.stringify({error:error.message,code:error.code??'FAILED',
    launcher:offline ? launcher : undefined}));
  process.exitCode=1;
}
