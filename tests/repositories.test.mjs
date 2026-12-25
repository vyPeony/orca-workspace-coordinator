import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { fillProject, fillRepositories } from '../dist/init.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'tools', 'repositories.mjs');
const files = ['PROJECT.md', 'REPOSITORIES.md'];
const template = (name) => readFileSync(join(root, 'templates', 'workspace', name), 'utf8');

function generated(root, project, repositories) {
  const destination = join(root, 'Projects', project);
  return [fillProject(template(files[0]), { privateRoot: root, destination, id: project, model: 'fictional-model',
    version: '架空の版', repositories }), fillRepositories(template(files[1]), repositories)];
}

function fixture(t) {
  const scratch = mkdtempSync(join(tmpdir(), 'owc-repositories-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const home = join(scratch, 'home');
  mkdirSync(home);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, TMPDIR: scratch, TMP: scratch, TEMP: scratch,
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: scratch, env, stdio: 'pipe' });
  function repo(name) {
    const path = join(scratch, name);
    mkdirSync(path, { recursive: true });
    git('init', '--quiet', path);
    return { name: name.split('/').at(-1), path };
  }
  const privateRoot = join(scratch, 'Private');
  function product(id, repositories) {
    const destination = join(privateRoot, 'Projects', id);
    mkdirSync(destination, { recursive: true });
    const documents = generated(privateRoot, id, repositories);
    files.forEach((name, index) => writeFileSync(join(destination, name), documents[index]));
    return destination;
  }
  const client = repo('Client');
  const dir = product('Atlas', [client]);
  const read = () => files.map((name) => readFileSync(join(dir, name), 'utf8'));
  const run = (op, path, ...args) => spawnSync(process.execPath, [cli, op, '--private-root', privateRoot, '--project', 'Atlas',
    '--path', path, ...args], { cwd: root, env, input: 'yes\n', encoding: 'utf8' });
  return { scratch, env, git, repo, product, client, dir, read, run, privateRoot };
}

const success = (result) => assert.equal(result.status, 0, result.stderr);

function registration(repo, suffix = repo.name.toLowerCase()) {
  return { ...repo, repoId: `fictional-${suffix}`, selector: `identity:wt2:local:${suffix}`, base: 'main' };
}

test('同一製品内の共有 Workspace ID は一括追加と復旧を妨げない', async (t) => {
  const f = fixture(t);
  const client = registration(f.client);
  const server = registration(f.repo('Server'));
  f.product('Atlas', [client, server]);
  const ledger = join(f.dir, files[1]);
  const original = f.read()[1];
  const shared = original.replaceAll('| 未確認 | local |', '| `fictional-shared-workspace` | local |');
  assert.notEqual(shared, original);
  writeFileSync(ledger, shared);
  const other = registration(f.repo('Common'));
  const options = { root: f.privateRoot, project: 'Atlas', repositories: [other] };
  const { planBulk, saveBulk, planRestore, saveRestore } = await import('../tools/repositories.mjs');
  const before = f.read();
  saveBulk(options, planBulk(options));
  saveRestore(options, planRestore(options));
  assert.deepEqual(f.read(), before);
  const conflictingRows = [shared.replace(server.repoId, client.repoId),
    shared.replace(server.selector, client.selector),
    shared.replaceAll(' | 未確認 | `', ' | `fictional-member` | `')];
  for (const text of conflictingRows) {
    writeFileSync(ledger, text);
    assert.throws(() => planBulk(options), /不整合|重複/);
  }
});

test('新規製品の照合は別製品で登録済みの Git または識別子を拒否する', async (t) => {
  const f = fixture(t);
  const { checkNewBulk } = await import('../tools/repositories.mjs');
  const client = registration(f.client);
  f.product('Atlas', [client]);
  const server = registration(f.repo('Server'));
  const check = (repositories) => checkNewBulk({ root: f.privateRoot, project: 'Beacon', repositories,
    documents: generated(f.privateRoot, 'Beacon', repositories) });
  assert.throws(() => check([client]), /他製品/);
  assert.throws(() => check([{ ...server, repoId: client.repoId }]), /他製品/);
  assert.throws(() => check([{ ...server, selector: client.selector }]), /他製品/);
  assert.ok(!existsSync(join(f.privateRoot, 'Projects', 'Beacon')));
});

test('非公開ルートや Projects が未作成でも新規照合は無書込で再比較できる', async (t) => {
  const f = fixture(t);
  const { checkNewBulk } = await import('../tools/repositories.mjs');
  const root = join(f.scratch, 'Another Private');
  const project = 'Beacon';
  const repositories = [registration(f.repo('Server'))];
  const options = { root, project, repositories, documents: generated(root, project, repositories) };
  const snapshot = () => JSON.stringify(checkNewBulk(options));
  const missing = snapshot();
  assert.equal(typeof missing, 'string');
  assert.equal(snapshot(), missing);
  assert.ok(!existsSync(root));
  mkdirSync(root);
  const privateOnly = snapshot();
  assert.notEqual(privateOnly, missing);
  assert.ok(!existsSync(join(root, 'Projects')));
  mkdirSync(join(root, 'Projects'));
  const projectsExist = snapshot();
  assert.notEqual(projectsExist, privateOnly);
  assert.equal(snapshot(), projectsExist);
  assert.ok(!existsSync(join(root, 'Projects', project)));
});

test('新規製品の照合は既存製品と NFKC が同じ ID や生成台帳の矛盾を拒否する', async (t) => {
  const f = fixture(t);
  const { checkNewBulk } = await import('../tools/repositories.mjs');
  const root = f.privateRoot;
  const server = registration(f.repo('Server'));
  const check = (project, repositories, documents = generated(root, project, repositories)) =>
    checkNewBulk({ root, project, repositories, documents });
  assert.throws(() => check('Atlas', [server]), /既に存在/);
  assert.throws(() => check('Ａｔｌａｓ', [server]), /既に存在|他製品/);
  const duplicate = registration(f.repo('Other/Ｓｅｒｖｅｒ'), 'other');
  assert.throws(() => check('Beacon', [server, duplicate]), /不整合|重複/);
  assert.throws(() => check('Beacon', [server], generated(root, 'Beacon', [{ ...server, base: 'different' }])), /照合情報|不整合/);
  assert.ok(!existsSync(join(root, 'Projects', 'Beacon')));
});

test('新規製品の照合は別製品の active 票を再比較し、候補への参照を拒否する', async (t) => {
  const f = fixture(t);
  const { checkNewBulk } = await import('../tools/repositories.mjs');
  const root = f.privateRoot;
  const project = 'Beacon';
  const repositories = [registration(f.repo('Server'))];
  const options = { root, project, repositories, documents: generated(root, project, repositories) };
  const before = JSON.stringify(checkNewBulk(options));
  task(f.dir, '`Client`');
  assert.notEqual(JSON.stringify(checkNewBulk(options)), before);
  task(f.dir, `\`Client\`\n\n架空の参照: ${repositories[0].selector}`);
  assert.throws(() => checkNewBulk(options), /進行中.*参照/);
});

test('一括追加は照合済み情報を追記し、一致済みの行と手編集をバイト単位で保持する', async (t) => {
  const f = fixture(t);
  const cwd = process.cwd();
  const atlas = { root: f.privateRoot, project: 'Atlas' };
  const client = registration(f.client);
  const server = registration(f.repo('Server'));
  const common = registration(f.repo('Common'));
  f.product(atlas.project, [client]);
  const notes = '\n\n架空の手記  \n';
  const [project, repos] = f.read();
  writeFileSync(join(f.dir, files[0]), (project.replace('| 対象 |', '| 対象 |  ') + notes).replace(/\r?\n/g, '\r\n'));
  writeFileSync(join(f.dir, files[1]), (repos.replace('| `main` | 未確認 |', '| `main` | 個別の役割 |') + notes).replace(/\r?\n/g, '\r\n'));
  const before = f.read();
  const { planBulk, saveBulk } = await import('../tools/repositories.mjs');
  const options = { ...atlas, repositories: [server, client, common] };
  const plan = planBulk(options);
  assert.equal(plan.changed, true);
  assert.ok(plan.lines.some((line) => line.includes(server.repoId)));
  assert.ok(plan.lines.some((line) => line.includes(common.selector)));
  assert.deepEqual(f.read(), before);
  saveBulk(options, plan);
  assert.equal(process.cwd(), cwd);
  const [afterProject, afterRepos] = f.read();
  assert.equal(afterProject.replace('、`Server`、`Common`', ''), before[0]);
  assert.equal(afterRepos.split('\r\n').filter((line) => ![server, common].some(({path}) => line.includes(path))).join('\r\n'), before[1]);
  for (const repo of [server, common]) {
    for (const text of [repo.repoId, repo.selector, repo.base]) assert.ok(afterRepos.includes(`\`${text}\``));
  }
  assert.equal(planBulk(options).changed, false);
});

test('別プロセスから直近一括追加だけを復旧し、2冊を追加前に戻す', async (t) => {
  const f = fixture(t);
  const target = { root: f.privateRoot, project: 'Atlas' };
  const { planBulk, saveBulk, planRestore } = await import('../tools/repositories.mjs');
  const server = { ...target, repositories: [registration(f.repo('Server'))] };
  saveBulk(server, planBulk(server));
  const beforeLastBulk = f.read();
  const common = { ...target, repositories: [registration(f.repo('Common'))] };
  saveBulk(common, planBulk(common));
  saveBulk(common, planBulk(common));
  const applied = f.read();
  assert.equal(planRestore(target).changed, true);
  assert.deepEqual(f.read(), applied);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { planRestore, saveRestore } from ${JSON.stringify(pathToFileURL(cli).href)};
    const target = JSON.parse(process.argv[1]);
    const plan = planRestore(target);
    console.log(plan.lines.join('\\n'));
    saveRestore(target, plan);
  `, JSON.stringify(target)], { cwd: root, env: f.env, encoding: 'utf8' });
  success(result);
  assert.match(result.stdout, /^- .*fictional-common/m);
  assert.deepEqual(f.read(), beforeLastBulk);
  assert.equal(planRestore(target).changed, false);
  assert.ok(existsSync(join(f.scratch, 'Common', '.git')));
});

test('同じ内容に戻した編集も一括追加後の更新として復旧を止める', async (t) => {
  const f = fixture(t);
  const options = { root: f.privateRoot, project: 'Atlas', repositories: [registration(f.repo('Server'))] };
  const { planBulk, saveBulk, planRestore } = await import('../tools/repositories.mjs');
  saveBulk(options, planBulk(options));
  const after = f.read();
  const path = join(f.dir, files[1]);
  writeFileSync(path, `${after[1]}\n架空の追記\n`);
  assert.throws(() => planRestore(options), /一括追加後に台帳が変更/);
  writeFileSync(path, after[1]);
  utimesSync(path, statSync(path).atime, new Date('2000-01-01T00:00:00Z'));
  assert.throws(() => planRestore(options), /一括追加後に台帳が変更/);
  assert.deepEqual(f.read(), after);
});

test('一括追加・復旧は umask によって元台帳のモードを変えない', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  const options = { root: f.privateRoot, project: 'Atlas', repositories: [registration(f.repo('Server'))] };
  const paths = files.map((name) => join(f.dir, name));
  paths.forEach((path) => chmodSync(path, 0o640));
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { statSync } from 'node:fs';
    import { planBulk, saveBulk, planRestore, saveRestore } from ${JSON.stringify(pathToFileURL(cli).href)};
    process.umask(0o077);
    const options = JSON.parse(process.argv[1]);
    const paths = JSON.parse(process.argv[2]);
    const printModes = () => console.log(paths.map((path) => (statSync(path).mode & 0o777).toString(8)).join(','));
    saveBulk(options, planBulk(options));
    printModes();
    saveRestore(options, planRestore(options));
    printModes();
  `, JSON.stringify(options), JSON.stringify(paths)], { cwd: root, env: f.env, encoding: 'utf8' });
  success(result);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ['640,640', '640,640']);
});

test('一括追加は選択の重複・既存行との衝突・他製品との識別子重複を拒否する', async (t) => {
  const f = fixture(t);
  const target = { root: f.privateRoot, project: 'Atlas' };
  const { planBulk } = await import('../tools/repositories.mjs');
  const client = registration(f.client);
  f.product('Atlas', [client]);
  const server = registration(f.repo('Server'));
  const before = f.read();
  const plan = (...repositories) => planBulk({ ...target, repositories });
  assert.throws(() => plan(server, server), /重複/);
  assert.throws(() => plan(client, { ...server, repoId: client.repoId }), /重複/);
  assert.throws(() => plan({ ...client, base: 'different' }), /衝突/);
  f.product('Beacon', [{ ...registration(f.repo('Remote')), selector: server.selector }]);
  assert.throws(() => plan(server), /他製品/);
  assert.deepEqual(f.read(), before);
});

test('一括追加の確認後に台帳・選択値・他製品の進行中の票が変わると保存しない', async (t) => {
  const f = fixture(t);
  const { planBulk, saveBulk } = await import('../tools/repositories.mjs');
  const server = registration(f.repo('Server'));
  const options = { root: f.privateRoot, project: 'Atlas', repositories: [server] };
  const beacon = f.product('Beacon', [f.repo('Remote')]);
  const preview = planBulk(options);
  assert.throws(() => saveBulk({ ...options, repositories: [{ ...server, base: 'other' }] }, preview), /確認後/);
  const [project] = f.read();
  writeFileSync(join(f.dir, files[0]), `${project}\n架空の追記\n`);
  assert.throws(() => saveBulk(options, preview), /確認後/);
  const before = f.read();
  const updated = planBulk(options);
  task(beacon, '`Remote`');
  assert.throws(() => saveBulk(options, updated), /確認後/);
  assert.deepEqual(f.read(), before);
});

test('復旧しようとする行を進行中の票が参照すれば両台帳を保持する', async (t) => {
  const f = fixture(t);
  const { planBulk, saveBulk, planRestore, saveRestore } = await import('../tools/repositories.mjs');
  const server = registration(f.repo('Server'));
  const options = { root: f.privateRoot, project: 'Atlas', repositories: [server] };
  saveBulk(options, planBulk(options));
  const preview = planRestore(options);
  const before = f.read();
  task(f.dir, `\`${server.selector}\``);
  assert.throws(() => saveRestore(options, preview), /進行中.*参照/);
  assert.throws(() => planRestore(options), /進行中.*参照/);
  assert.deepEqual(f.read(), before);
});

test('追加は既定で差分だけを表示し、yes が入力済みでも保存しない', (t) => {
  const f = fixture(t);
  const server = f.repo('Server');
  const before = f.read();
  const result = f.run('add', server.path);
  success(result);
  for (const text of [...files, '変更前', '変更後', 'Server']) assert.ok(result.stdout.includes(text), text);
  assert.deepEqual(f.read(), before);
});

test('追加は --apply と yes で2冊だけ更新し、手記と個別の改行を保つ', (t) => {
  const f = fixture(t);
  const server = f.repo('Server');
  const [project, repos] = f.read();
  const notes = '\n\n任意の手記と空白  \n\n| 別表 | 値 |\n| --- | --- |\n| 記録 | 保つ |';
  writeFileSync(join(f.dir, files[0]), (project.trimEnd() + notes).replaceAll('\n', '\r\n'));
  writeFileSync(join(f.dir, files[1]), repos.trimEnd() + notes + '\n');
  const before = f.read();
  success(f.run('add', server.path, '--apply'));
  const [afterProject, afterRepos] = f.read();
  assert.equal(afterProject.replace('、`Server`', ''), before[0]);
  assert.equal(afterRepos.split('\n').filter((line) => !line.includes(server.path)).join('\n'), before[1]);
  assert.match(afterRepos, /\| 未確認 \| 未確認 \| `Server` \|/);
});

test('移転済みの Git ルートを記録するだけで、名前や別欄は変えない', (t) => {
  const f = fixture(t);
  const target = join(f.scratch, 'Relocated');
  const before = f.read();
  renameSync(f.client.path, target);
  const result = f.run('move', f.client.path, '--to', target, '--apply');
  success(result);
  assert.ok(result.stdout.includes(f.client.path) && result.stdout.includes(target));
  assert.deepEqual(f.read(), [before[0], before[1].replace(f.client.path, () => target)]);
  assert.ok(existsSync(join(target, '.git')));
  assert.ok(!existsSync(f.client.path));
});

test('除外は2冊から除くだけで、最後の Git ルートもディスク上に残す', (t) => {
  const f = fixture(t);
  const before = f.read();
  success(f.run('remove', f.client.path, '--apply'));
  assert.deepEqual(f.read(), [before[0].replace('| 対象 | `Client` |', '| 対象 | |'),
    before[1].split('\n').filter((line) => !line.includes(f.client.path)).join('\n')]);
  assert.ok(existsSync(join(f.client.path, '.git')));
  success(f.run('add', f.client.path));
});

test('移転元がまだ存在するなら、台帳も Git も変更しない', (t) => {
  const f = fixture(t);
  const target = f.repo('Other').path;
  const before = f.read();
  const result = f.run('move', f.client.path, '--to', target, '--apply');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /移転元.*存在/);
  assert.deepEqual(f.read(), before);
});

function held(f, result, reason, before) {
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, reason);
  assert.deepEqual(f.read(), before);
}

test('対象メンバーが台帳2冊で一致しないときは追加しない', (t) => {
  const f = fixture(t);
  writeFileSync(join(f.dir, files[0]), f.read()[0].replace('| 対象 | `Client` |', '| 対象 | `Other` |'));
  held(f, f.run('add', f.repo('Server').path, '--apply'), /PROJECT\.md と REPOSITORIES\.md.*対象が不整合/, f.read());
});

test('自製品に登録済みのパスや同名の別ルートは二重追加しない', (t) => {
  const f = fixture(t);
  const before = f.read();
  held(f, f.run('add', f.client.path, '--apply'), /重複/, before);
  held(f, f.run('add', f.repo('New/Client').path, '--apply'), /メンバー名が重複/, before);
});

test('他製品に登録済みの名前やパスは追加しない', (t) => {
  const f = fixture(t);
  const server = f.repo('Other/Server');
  f.product('Beacon', [server]);
  const before = f.read();
  held(f, f.run('add', server.path, '--apply'), /他製品/, before);
  held(f, f.run('add', f.repo('New/Server').path, '--apply'), /他製品/, before);
});

test('他製品台帳を照合できないときは保留する', (t) => {
  const f = fixture(t);
  const server = f.repo('Server');
  rmSync(join(f.product('Beacon', [server]), files[1]));
  held(f, f.run('add', f.repo('Other').path, '--apply'), /他製品/, f.read());
});

test('選択対象と同じ Git 共通管理領域をもつ linked worktree は追加しない', (t) => {
  const f = fixture(t);
  f.git('-C', f.client.path, '-c', 'user.name=Fictional Test', '-c', 'user.email=fictional@example.invalid',
    'commit', '--quiet', '--allow-empty', '-m', 'fixture');
  const worktree = join(f.scratch, 'Linked');
  f.git('-C', f.client.path, 'worktree', 'add', '--quiet', '--detach', worktree);
  held(f, f.run('add', worktree, '--apply'), /共通 Git/, f.read());
});

test('リンクを入口とするパスは追加しない', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  const path = join(f.scratch, 'Linked');
  symlinkSync(f.repo('Server').path, path, 'dir');
  held(f, f.run('add', path, '--apply'), /リンク/, f.read());
});

for (const [kind, reference] of [
  ['ID', () => 'id:fictional-client-42'], ['パス', (f) => f.client.path], ['名前', () => 'CLIENT'],
]) {
  test(`進行中のタスク票が ${kind} で参照するリポジトリは除外しない`, (t) => {
    const f = fixture(t);
    const active = join(f.dir, 'Tasks', 'active');
    mkdirSync(active, { recursive: true });
    writeFileSync(join(f.dir, files[1]), f.read()[1].replace('| 未確認 | 未確認 | `Client`', '| `fictional-client-42` | 未確認 | `Client`'));
    writeFileSync(join(active, 'TASK-001.md'), `# 架空のタスク票\n- 対象 Workspace と選択メンバー: ${reference(f)}\n`);
    held(f, f.run('remove', f.client.path, '--apply'), /進行中.*参照/, f.read());
  });
}

test('参照対象を特定できないタスク票があれば保留する', (t) => {
  const f = fixture(t);
  const active = join(f.dir, 'Tasks', 'active');
  mkdirSync(active, { recursive: true });
  writeFileSync(join(active, 'TASK-001.md'), '# 架空のタスク票\n- 対象 Workspace と選択メンバー: 未確認\n');
  held(f, f.run('remove', f.client.path, '--apply'), /進行中.*判定/, f.read());
});

test('進行中の票が変更対象と無関係な既存メンバーだけを示す場合は除外できる', (t) => {
  const f = fixture(t);
  const server = f.repo('Server');
  success(f.run('add', server.path, '--apply'));
  const active = join(f.dir, 'Tasks', 'active');
  mkdirSync(active, { recursive: true });
  writeFileSync(join(active, 'TASK-001.md'), '# 架空のタスク票\n- 対象 Workspace と選択メンバー: `Server`\n');
  success(f.run('remove', f.client.path, '--apply'));
});

function task(product, reference) {
  const active = join(product, 'Tasks', 'active');
  mkdirSync(active, { recursive: true });
  writeFileSync(join(active, 'TASK-001.md'), `# 架空のタスク票\n- 対象 Workspace と選択メンバー: ${reference}\n`);
}

test('他製品の進行中の票が変更対象を参照する場合は除外しない', (t) => {
  const f = fixture(t);
  const beacon = f.product('Beacon', [f.repo('Server')]);
  task(beacon, `\`Server\`\n- 関連: ${f.client.path}`);
  held(f, f.run('remove', f.client.path, '--apply'), /進行中.*参照/, f.read());
});

test('他製品の進行中の票はその製品の登録メンバーで無関係と判定する', (t) => {
  const f = fixture(t);
  const beacon = f.product('Beacon', [f.repo('Server')]);
  task(beacon, '`Server`');
  success(f.run('add', f.repo('Common').path, '--apply'));
  const before = f.read();
  task(beacon, '`Common`');
  held(f, f.run('remove', f.client.path, '--apply'), /進行中.*判定/, before);
});

async function applyWithTaskChange(t, f, onConfirm, reason) {
  const before = f.read();
  const child = spawn(process.execPath, [cli, 'remove', '--private-root', f.privateRoot, '--project', 'Atlas',
    '--path', f.client.path, '--apply'], { cwd: root, env: f.env });
  t.after(() => child.kill());
  let output = '';
  let error = '';
  let answered = false;
  child.stderr.on('data', (buffer) => { error += buffer; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    output += chunk;
    if (!answered && output.includes('yes と入力してください')) {
      answered = true;
      onConfirm();
      child.stdin.end('yes\n');
    }
  });
  const [status] = await once(child, 'close');
  assert.ok(answered);
  held(f, { status, stderr: error }, reason, before);
}

test('確認中にタスク票が追加された場合は再照合で保留する', { timeout: 10000 }, async (t) => {
  const f = fixture(t);
  await applyWithTaskChange(t, f, () => task(f.dir, '`Client`'), /進行中.*参照/);
});

test('確認中に他製品のタスク票が追加された場合は無関係でも再照合で保留する', { timeout: 10000 }, async (t) => {
  const f = fixture(t);
  const beacon = f.product('Beacon', [f.repo('Server')]);
  await applyWithTaskChange(t, f, () => task(beacon, '`Server`'), /確認後に.*変わりました/);
});

test('2冊目の置換に失敗しても、更新前後の控えが揃い、次の更新は復旧まで保留される', (t) => {
  const f = fixture(t);
  const server = f.repo('Server');
  const before = f.read();
  const preload = join(f.scratch, 'fictional-rename-failure.mjs');
  writeFileSync(preload, `import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const original = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === 'REPOSITORIES.md') throw Object.assign(new Error('fixture'), {code: 'EIO'});
      return original(from, to);
    };
    syncBuiltinESMExports();\n`);
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, cli, 'add', '--private-root', f.privateRoot,
    '--project', 'Atlas', '--path', server.path, '--apply'], { cwd: root, env: f.env, input: 'yes\n', encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /復旧手順/);
  const partial = f.read();
  assert.notEqual(partial[0], before[0]);
  assert.equal(partial[1], before[1]);
  const pending = join(f.dir, '.owc-repositories-pending');
  const copy = (name) => readFileSync(join(pending, name), 'utf8');
  assert.ok(existsSync(join(pending, 'READY')));
  assert.deepEqual(files.map((name) => copy(`${name}.before`)), before);
  assert.equal(copy('PROJECT.md.after'), partial[0]);
  assert.ok(copy('REPOSITORIES.md.after').includes(server.path));
  held(f, f.run('add', server.path, '--apply'), /復旧手順/, partial);
  // 架空データだけで、両冊の更新前控えへ戻してから再試行する。
  files.forEach((name) => writeFileSync(join(f.dir, name), copy(`${name}.before`)));
  rmSync(pending, { recursive: true });
  assert.deepEqual(f.read(), before);
  success(f.run('add', server.path, '--apply'));
});

test('HTML コメントに隠れた複製台帳は本物と見なさない', (t) => {
  const f = fixture(t);
  const [project] = f.read();
  writeFileSync(join(f.dir, files[0]), `<!--\n${project}\n-->\n`);
  held(f, f.run('add', f.repo('Server').path, '--apply'), /不整合/, f.read());
});

test('コードフェンス内にしか選択メンバーの記入がない票は保留する', (t) => {
  const f = fixture(t);
  const server = f.repo('Server');
  success(f.run('add', server.path, '--apply'));
  const active = join(f.dir, 'Tasks', 'active');
  mkdirSync(active, { recursive: true });
  writeFileSync(join(active, 'TASK-001.md'), '# 架空のタスク票\n```md\n- 対象 Workspace と選択メンバー: `Server`\n```\n');
  held(f, f.run('remove', f.client.path, '--apply'), /進行中.*判定/, f.read());
});
