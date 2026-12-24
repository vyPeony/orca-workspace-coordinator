const unknown = '未確認';
const code = (value: string) => `\`${value}\``;
const unsafe = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\ufffd|`<>]/u;
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/iu;
const placeholder = /^(?:auto(?:-mode)?|default|(?:example|sample)(?:-.*)?|model-id|your-model-id|placeholder|todo|tbd|unknown|none|n\/a|未確認|未設定)$/iu;

export function isSafeCell(value: string) {
  return value.length > 0 && !unsafe.test(value);
}

export function isSafeComponent(value: string) {
  return isSafeCell(value) && !/[. ]$|["*:?\\/]/u.test(value) && !device.test(value) && !/^\.git$/iu.test(value);
}

export function isProjectId(value: string) {
  return isSafeComponent(value) && /^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_. -]*$/u.test(value);
}

export function isModelId(value: string) {
  return /^[a-z\d][a-z\d._:+@/-]*$/i.test(value) && !placeholder.test(value) &&
    value.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !placeholder.test(part));
}

type Repository = { path: string; name: string; base: string | undefined; repoId?: string; selector?: string };
type Project = {
  privateRoot: string;
  destination: string;
  id: string;
  model: string;
  version: string;
  repositories: Repository[];
};

function replaceRow(template: string, row: RegExp, replacement: (label: string) => string) {
  if (!row.test(template)) throw new Error('配布テンプレートの記入欄を確認できません。');
  return template.replace(row, (_, label: string) => replacement(label));
}

export function fillProject(template: string, project: Project) {
  const fields = [
    ['`projectId`', code(project.id)],
    ['個人領域ルート（絶対パス）', code(project.privateRoot)],
    ['プロジェクト領域（絶対パス）', code(project.destination)],
    ['`workerModelId`（Worker 起動時の要求モデル ID の正本）', code(project.model)],
    ['モデルの固定が必須か（必須／不要）', '必須'],
    ['対象', project.repositories.map(({ name }) => code(name)).join('、')],
    ['対象外', '上記以外のリポジトリ、Workspace、製品'],
    ['OWC 配布物の取得版', project.version],
    ['Bot に適用した規則版（SOUL）', '未適用'],
    ['適用した規則への手動差分の有無', '対象外'],
  ];
  for (const [label, value] of fields) {
    const pattern = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    template = replaceRow(template, new RegExp(`^\\| (${pattern}) \\|[^|]*\\|$`, 'm'),
      (heading) => `| ${heading} | ${value} |`);
  }
  return template;
}

export function fillRepositories(template: string, repositories: Repository[]) {
  return replaceRow(template, /^\| 未確認 \| 未確認 \| \| \| 未確認 \| 未確認 \| 未確認 \| 未確認 \| \|$/m,
    () => repositories.map(({ name, path, base, repoId, selector }) => [
      repoId ? code(repoId) : unknown, unknown, code(name), code(path), unknown, 'local',
      selector ? code(selector) : unknown, base ? code(base) : unknown, unknown,
    ].map((cell) => `| ${cell} `).join('') + '|').join(template.includes('\r\n') ? '\r\n' : '\n'));
}
