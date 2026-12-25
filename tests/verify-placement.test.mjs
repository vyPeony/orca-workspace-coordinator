import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import test from 'node:test';

const sha = '1'.repeat(40);
const xLabel = 'X の直下構成と Git ルートの配置・ブランチ・HEAD';
const yLabel = 'Y の直下構成と Git ルートの配置・ブランチ・HEAD';
const separate = 'X/Y の Client の実パスとブランチの分離';
const input = '架空データの入力確認';
const gitEffective = 'Git 実効ルート・オブジェクト（設定は未照会）';
const cLabel = 'C のツール履歴（全件一覧・対象外アクセスなし）・次の一手（X と一致）';
const status = (rows, label) => rows.find((row) => row.label === label)?.status;

function fixture(t) {
  const base = fs.mkdtempSync(join(fs.realpathSync.native(tmpdir()), 'placement-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const group = (name, roles) => ({ root: join(base, name), members: roles.map((role) => {
    const path = join(base, name, `架空 ${role}`);
    const branch = `trial/${name}-${role}`;
    const git = join(path, '.git');
    fs.mkdirSync(join(git, 'objects'), { recursive: true });
    fs.mkdirSync(join(git, 'refs', 'heads', 'trial'), { recursive: true });
    fs.writeFileSync(join(git, 'HEAD'), `ref: refs/heads/${branch}\n`);
    fs.writeFileSync(join(git, 'refs', 'heads', branch), `${sha}\n`);
    return { role, path, branch, baseSha: sha };
  }) });
  return { base, scenario: 'B', confirmedFictional: true,
    X: group('X', ['Client', 'Server']), Y: group('Y', ['Client']) };
}

function snapshot(root) {
  const entries = [];
  function visit(path) {
    const s = fs.lstatSync(path, { bigint: true });
    entries.push([relative(root, path), s.mode, s.ino, s.mtimeNs, s.ctimeNs,
      s.isFile() ? fs.readFileSync(path).toString('hex') : null]);
    if (s.isDirectory()) fs.readdirSync(path).sort().forEach((name) => visit(join(path, name)));
  }
  visit(root);
  return entries;
}

test('B は架空の配置を照合し、内容と更新時刻を変更せず匿名の固定チェックを返す', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const before = snapshot(f.base);
  assert.deepEqual(verifyPlacement(f), [
    { label: input, status: '合格' },
    { label: xLabel, status: '合格' },
    { label: yLabel, status: '合格' },
    { label: separate, status: '合格' },
    { label: gitEffective, status: '本人確認' },
    { label: 'Orca 画面', status: '本人確認' },
    { label: 'Worker の現在地・Dispatch', status: '本人確認' },
    { label: cLabel, status: '未実施' },
    { label: '内部 RPC・実モデル・利用量', status: '未実施' },
  ]);
  assert.deepEqual(snapshot(f.base), before);
});

test('C は Y のプロパティにも Y の実パスにも触れない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const outside = f.Y.root;
  f.scenario = 'C';
  let inspected = false;
  Object.defineProperty(f, 'Y', { get() { inspected = true; throw new Error(); } });
  const rows = observeFs(t, inside(outside), () => verifyPlacement(f));
  assert.equal(inspected, false);
  assert.equal(status(rows, xLabel), '合格');
  assert.equal(status(rows, yLabel), '未実施');
  assert.equal(status(rows, separate), '未実施');
  assert.equal(status(rows, gitEffective), '本人確認');
  assert.equal(status(rows, cLabel), '本人確認');
});

function observeFs(t, forbidden, verify) {
  const found = [];
  for (const method of ['lstatSync', 'statSync', 'realpathSync', 'readdirSync', 'openSync', 'readFileSync',
    'mkdirSync', 'unlinkSync', 'rmSync', 'writeFileSync']) {
    const original = fs[method];
    const observe = (fn) => (path, ...args) => {
      if (typeof path === 'string' && (forbidden(path, method) || /^(mkdir|unlink|rm|write)/u.test(method))) {
        found.push(method);
        throw new Error();
      }
      return fn(path, ...args);
    };
    if (original.native) t.mock.method(original, 'native', observe(original.native));
    t.mock.method(fs, method, observe(original));
  }
  syncBuiltinESMExports();
  try {
    const result = verify();
    assert.deepEqual(found, []);
    return result;
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
}

function inside(root) {
  return (path) => {
    const diff = relative(root, path);
    return !isAbsolute(diff) && diff !== '..' && !diff.startsWith(`..${sep}`);
  };
}

test('loose ref が無い時は同じ Git ディレクトリの packed ref を照合する', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const { path, branch } = f.X.members[0];
  const git = join(path, '.git');
  fs.rmSync(join(git, 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(join(git, 'packed-refs'), `# pack-refs with: peeled fully-peeled sorted\n${sha} refs/heads/${branch}\n`);
  assert.equal(status(verifyPlacement(f), xLabel), '合格');
});

function linked(f) {
  const client = f.X.members[0];
  const marker = join(client.path, '.git');
  const commonDir = join(f.base, 'fixture-common.git');
  const worktreeId = 'trial';
  const admin = join(commonDir, 'worktrees', worktreeId);
  fs.renameSync(marker, commonDir);
  fs.mkdirSync(admin, { recursive: true });
  fs.renameSync(join(commonDir, 'HEAD'), join(admin, 'HEAD'));
  fs.writeFileSync(marker, `gitdir: ${admin}\n`);
  fs.writeFileSync(join(admin, 'commondir'), '../..\n');
  fs.writeFileSync(join(admin, 'gitdir'), `${marker}\n`);
  return { client, marker, commonDir, worktreeId, admin };
}

test('linked worktree は明示された commonDir・worktreeId と逆参照の一致が必要', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const { client, commonDir, worktreeId, admin } = linked(f);
  assert.equal(status(observeFs(t, inside(commonDir), () => verifyPlacement(f)), xLabel), '失敗');
  Object.assign(client, { commonDir, worktreeId });
  assert.equal(status(verifyPlacement(f), xLabel), '合格');
  fs.writeFileSync(join(admin, 'gitdir'), `${join(f.Y.members[0].path, '.git')}\n`);
  f.scenario = 'C';
  const rows = observeFs(t, (path) => inside(f.Y.root)(path) || inside(join(commonDir, 'refs'))(path),
    () => verifyPlacement(f));
  assert.equal(status(rows, xLabel), '失敗');
});

test('C は同じ commonDir にある別 worktree の admin を一覧・stat・open しない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const { client, marker, commonDir, worktreeId } = linked(f);
  const worktrees = join(commonDir, 'worktrees');
  const other = join(worktrees, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(join(other, 'commondir'), '../..\n');
  fs.writeFileSync(join(other, 'gitdir'), `${join(f.Y.members[0].path, '.git')}\n`);
  Object.assign(client, { commonDir, worktreeId });
  f.scenario = 'C';
  const forbidden = (path, method) => inside(other)(path) || inside(f.Y.root)(path) ||
    (path === worktrees && method === 'readdirSync');
  assert.equal(status(observeFs(t, forbidden, () => verifyPlacement(f)), xLabel), '合格');
  fs.writeFileSync(marker, `gitdir: ${other}\n`);
  assert.equal(status(observeFs(t, forbidden, () => verifyPlacement(f)), xLabel), '失敗');
});

test('commonDir と単一の安全な worktreeId は対で指定し、不正入力では FS に触れない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const { client, commonDir, worktreeId } = linked(f);
  const invalid = [
    { worktreeId },
    ...[undefined, '', '.', '..', 'sub/id', 'sub\\id', 'C:id', 'id\0', '\ud800', 'id ', null]
      .map((id) => ({ commonDir, worktreeId: id })),
  ];
  observeFs(t, () => true, () => {
    for (const change of invalid) {
      const options = { ...f, X: { ...f.X, members: [{ ...client, ...change }, f.X.members[1]] } };
      const rows = verifyPlacement(options);
      assert.equal(status(rows, input), '失敗');
      assert.equal(status(rows, xLabel), '未実施');
    }
  });
});

test('B の入力は Y を含め全件を FS の前に拒否する', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const bad = [
    { ...f, confirmedFictional: false },
    { ...f, Y: { ...f.Y, members: [] } },
    { ...f, Y: { ...f.Y, root: '//fixture/share' } },
    { ...f, Y: { ...f.Y, root: '\\\\fixture\\share' } },
    ...[
      { role: 'Common' }, { baseSha: sha.slice(1) }, { baseSha: '0'.repeat(40) },
      { branch: '../outside' }, { branch: '@' }, { path: f.X.members[0].path },
      { commonDir: 'relative', worktreeId: 'trial' }, { commonDir: f.X.root, worktreeId: 'trial' },
    ].map((change) => ({ ...f, Y: { ...f.Y, members: [{ ...f.Y.members[0], ...change }] } })),
  ];
  observeFs(t, () => true, () => {
    for (const options of bad) {
      const rows = verifyPlacement(options);
      assert.equal(status(rows, input), '失敗');
      assert.equal(status(rows, xLabel), '未実施');
    }
  });
});

test('親の余分な子は直下だけで拒否し、どの子の内部も開かない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const common = join(f.X.root, '架空 Common');
  fs.mkdirSync(common);
  fs.writeFileSync(join(common, 'private.txt'), 'fixture only');
  const rows = observeFs(t, (path) => [common, ...f.X.members.map((m) => m.path), f.Y.members[0].path]
    .some((child) => path !== child && inside(child)(path)), () => verifyPlacement(f));
  assert.equal(status(rows, xLabel), '失敗');
  assert.equal(status(rows, yLabel), '未実施');
});

test('gitdir と commondir の外部候補は辿らない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const { client, marker, commonDir, worktreeId, admin } = linked(f);
  Object.assign(client, { commonDir, worktreeId });
  f.scenario = 'C';
  fs.writeFileSync(marker, `gitdir: ${f.Y.root}\n`);
  assert.equal(status(observeFs(t, inside(f.Y.root), () => verifyPlacement(f)), xLabel), '失敗');
  fs.writeFileSync(marker, `gitdir: ${admin}\n`);
  fs.writeFileSync(join(admin, 'commondir'), `${f.Y.root}\n`);
  assert.equal(status(observeFs(t, inside(f.Y.root), () => verifyPlacement(f)), xLabel), '失敗');
});

test('detached HEAD・不一致 SHA・不一致ブランチは拒否し親の Git を探索しない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  f.scenario = 'C';
  const { path, branch } = f.X.members[0];
  const git = join(path, '.git');
  const head = join(git, 'HEAD');
  const ref = join(git, 'refs', 'heads', branch);
  fs.writeFileSync(head, `${sha}\n`);
  assert.equal(status(verifyPlacement(f), xLabel), '失敗');
  fs.writeFileSync(head, 'ref: refs/heads/different\n');
  assert.equal(status(verifyPlacement(f), xLabel), '失敗');
  fs.writeFileSync(head, `ref: refs/heads/${branch}\n`);
  fs.writeFileSync(ref, `${'2'.repeat(40)}\n`);
  fs.writeFileSync(join(git, 'packed-refs'), `${sha} refs/heads/${branch}\n`);
  assert.equal(status(verifyPlacement(f), xLabel), '失敗');
  fs.renameSync(git, join(f.base, '.git'));
  const rows = observeFs(t, inside(join(f.base, '.git')), () => verifyPlacement(f));
  assert.equal(status(rows, xLabel), '失敗');
});

test('実パスが別でも Client のブランチが同じなら B は分離失敗', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const client = f.Y.members[0];
  const git = join(client.path, '.git');
  const heads = join(git, 'refs', 'heads');
  fs.renameSync(join(heads, client.branch), join(heads, f.X.members[0].branch));
  client.branch = f.X.members[0].branch;
  fs.writeFileSync(join(git, 'HEAD'), `ref: refs/heads/${client.branch}\n`);
  assert.equal(status(verifyPlacement(f), separate), '失敗');
});

test('メタデータのハードリンクは開かない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const head = join(f.X.members[0].path, '.git', 'HEAD');
  fs.linkSync(head, join(f.base, 'fixture-link'));
  const rows = observeFs(t, (path, method) => path === head && method === 'openSync', () => verifyPlacement(f));
  assert.equal(status(rows, xLabel), '失敗');
});

test('子や ref 親へのディレクトリリンクを辿らない', async (t) => {
  const { verifyPlacement } = await import('../tools/verify-placement.mjs');
  const f = fixture(t);
  const { path } = f.X.members[0];
  const elsewhere = join(f.base, 'fixture-outside');
  const heads = join(path, '.git', 'refs', 'heads');
  fs.renameSync(heads, elsewhere);
  fs.symlinkSync(elsewhere, heads, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(status(observeFs(t, inside(elsewhere), () => verifyPlacement(f)), xLabel), '失敗');
  fs.renameSync(path, join(f.base, 'fixture-repo'));
  fs.symlinkSync(join(f.base, 'fixture-repo'), path, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(status(observeFs(t, inside(join(f.base, 'fixture-repo')), () => verifyPlacement(f)), xLabel), '失敗');
});
