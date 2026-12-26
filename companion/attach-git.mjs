import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './transport.mjs';

const upstream = 'https://github.com/alexanderolvera/dfhack-mcp.git';
const pin = '1e2e8f33879f1236abbda2d22d1d067626728300';
const tree = '89fe5170136bbbbb43233eacf6da5f9c3d12f566';

function run(...args) {
  const proc = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  if (proc.error) throw proc.error;
  return proc;
}
function git(...args) {
  const proc = run(...args);
  if (proc.status !== 0) throw new Error(proc.stderr.trim() || 'git failed');
  return proc.stdout.trim();
}

function attach() {
  const [, , mode, fork] = process.argv;
  if (fork && !/^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(fork))
    throw new Error('Expected a GitHub HTTPS repository URL.');
  if (Object.keys(process.env).some(k=>/^GIT_(DIR|WORK_TREE|OBJECT_DIRECTORY|INDEX_FILE|COMMON_DIR)$/i.test(k)))
    throw new Error('Unset Git path overrides first.');
  if (existsSync(join(root,'.git')) || run('rev-parse','--git-dir').status === 0)
    throw new Error('Refusing to change an existing repository.');
  console.log('Project',root,'\nUpstream',upstream,'\nBase',pin,'\nOrigin',fork || '(none)');
  if (mode!=='--attach') {
    console.log('Dry run. Use --attach [fork-url] to create a local companion branch from the imported revision.');
    return;
  }
  git('ls-remote','--exit-code',upstream,'refs/heads/main');
  if (fork) git('ls-remote','--exit-code',fork,'HEAD');
  git('init','--initial-branch=companion');
  git('remote','add','upstream',upstream);
  git('fetch','--no-tags','upstream','main');
  if (git('rev-parse',pin+'^{tree}') !== tree) throw new Error('Unexpected upstream tree.');
  // Populate only the new branch and index. Never check out over the local project.
  git('reset','--mixed',pin);
  if (fork) git('remote','add','origin',fork);
  console.log(git('status','--short','--branch'));
}

try { attach(); }
catch (e) { console.error(e.message); process.exitCode=1; }
