import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '');
export const dataRoot = join(root, '.fortress');
const spawn = promisify(execFile);

export function problem(code, message) {
  return Object.assign(new Error(code + ' - ' + message), { code });
}

export function gameDirectory() {
  const common = join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam','steamapps','common');
  return resolve(process.env.DF_GAME_DIR || join(common, 'Dwarf Fortress'));
}

export function installation() {
  const game = gameDirectory();
  const exe = process.platform === 'win32' ? 'dfhack-run.exe' : 'dfhack-run';
  const runner = process.env.DF_COMPANION_RUNNER ||
    [join(dirname(game), 'DFHack', 'hack', exe), join(game, exe), join(game, 'hack', exe)].find(existsSync);
  if (!runner || !existsSync(runner)) throw problem('NO_RUNNER', 'Cannot locate DFHack. Set DF_COMPANION_RUNNER to dfhack-run.');
  const config = join(game, 'dfhack-config', 'remote-server.json');
  if (!existsSync(config)) throw problem('NO_CONFIG','Set DF_GAME_DIR to the game directory after launching with DFHack.');
  const settings = JSON.parse(readFileSync(config, 'utf8').replace(/^\uFEFF/, ''));
  if (settings.allow_remote !== false) throw problem('NONLOCAL','A local-only DFHack configuration is required.');
  const port = settings.port ?? 5000;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw problem('BAD_PORT','Invalid DFHack port.');
  return { runner: resolve(runner), game, port };
}

export function decodeReply(output) {
  const index = output.indexOf('FORTRESS_JSON ');
  if (index < 0) throw problem('BAD_REPLY','No response from the observation script.');
  let reply;
  try { reply = JSON.parse(output.slice(index + 'FORTRESS_JSON '.length).trim()); }
  catch { throw problem('BAD_REPLY','Incomplete DFHack observation. Retry on the paused map.'); }
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) throw problem('BAD_REPLY','Expected an object.');
  if (reply.error) throw problem(reply.code ?? 'SENSOR_ERROR', String(reply.error).slice(0,500));
  if (reply.data?.fog_of_war && reply.data.fog_of_war !== 'applied') throw problem('VISIBILITY','Fog-of-war filter not applied.');
  const state = reply.state || reply;
  if (!state.ui?.mode || !state.dfhack_version) throw problem('BAD_REPLY','Missing state identification.');
  return reply;
}

export function transport() {
  const selected=process.env.DF_COMPANION_TRANSPORT ?? 'auto';
  if (!['auto','rpc','file'].includes(selected)) throw problem('CONFIG','Use auto, rpc, or file.');
  if (selected!=='auto') return selected;
  return existsSync(join(dataRoot,'session')) ? 'file' : 'rpc';
}

export async function exchange(dir,action,params,timeout=8000) {
  const id=randomBytes(16).toString('hex');
  const until=Date.now()+timeout;
  const packet=JSON.stringify({id,action,params,expires:Math.ceil(until/1000)});
  const request=join(dir,'request.json'), stage=join(dir,id+'.tmp');
  const lock=join(dir,'publish.tmp');
  const reply=join(dir,'reply-'+id+'.json');
  let sent=false;
  writeFileSync(stage,packet,{flag:'wx'});
  try {
    while (Date.now()<until) {
      if (!sent && !existsSync(request)) {
        try {
          writeFileSync(lock,id,{flag:'wx'});
          try {
            if (!existsSync(request)) {
              renameSync(stage,request);
              sent=true;
            }
          } finally {
            rmSync(lock,{force:true});
          }
        } catch (e) {
          if (e.code!=='EEXIST') throw e;
        }
      }
      if (sent && existsSync(reply)) {
        if (statSync(reply).size>2*1024*1024) throw problem('BAD_REPLY','Reply is too large.');
        return decodeReply(readFileSync(reply,'utf8'));
      }
      await sleep(60);
    }
    throw problem('NOT_CONNECTED','No game reply. Open Dwarf Fortress with DFHack and wait for loading to finish. If needed, check autostart or use the launcher command.');
  } finally {
    rmSync(stage,{force:true});
    rmSync(reply,{force:true});
  }
}

export async function live(action, params = {}) {
  if (transport()==='file') return exchange(dataRoot,action,params);
  const { runner, port } = installation();
  const dir = root.replaceAll('\\','/');
  const hex = Buffer.from(JSON.stringify(params)).toString('hex');
  const args = ['lua', '-f', dir + '/companion/bridge.lua', dir, action, hex];
  try {
    const {stdout} = await spawn(runner,args,{windowsHide:true, timeout:10000, maxBuffer:2*1024*1024,
      cwd:dirname(runner), env:{...process.env, DFHACK_PORT:String(port)}, encoding:'utf8'});
    return decodeReply(stdout);
  } catch (e) {
    if (e.killed) throw problem('TIMEOUT','DFHack did not respond in ten seconds. Wait for loading to finish.');
    if (typeof e.code === 'string' && e.message.startsWith(e.code + ' -')) throw e;
    if (/connect.*(localhost|127\.0\.0\.1)|refused|cannot connect/i.test(e.stderr + e.stdout))
      throw problem('NOT_CONNECTED','Cannot reach DFHack on localhost:' + port + '. Is the game running and local access allowed?');
    throw problem('RUNNER_ERROR', String(e.stderr || e.stdout || e.message).trim().slice(0,500));
  }
}
