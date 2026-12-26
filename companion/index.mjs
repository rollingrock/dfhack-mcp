import { checkIn, createExecutor, tools } from './tools.mjs';
import { dataRoot, installation, root, transport } from './transport.mjs';
import { mkdirSync } from 'node:fs';
import { serve } from './stdio.mjs';
import { watch } from './watch.mjs';

const execute = createExecutor();
const [name='help', ...rest] = process.argv.slice(2);
const print = result => console.log(JSON.stringify(result,null,2));
const link = root.replaceAll('\\','/')+'/companion/link.lua';
const launcher = 'lua -f '+(link.includes(' ') ? JSON.stringify(link) : link);

try {
  if (name==='serve') await serve(tools,execute);
  else if (name==='help') {
    console.log('Fortress companion - player-visible observations only\nnode companion/index.mjs <name> [JSON object]\n');
    for (const tool of tools) console.log(tool.name.padEnd(15) + tool.description);
    console.log('\nAdditional commands: setup, doctor, watch [seconds], serve');
  } else if (name==='setup') {
    mkdirSync(dataRoot,{recursive:true});
    console.log('Open DFHack with Ctrl+Shift+D, then enter this once per game session.');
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
