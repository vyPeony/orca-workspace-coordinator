# 初回試用：架空の2リポジトリで台帳を作る

配布済みの `README.md` と同じフォルダで、Windows PowerShell または Ubuntu bash を開きます。必要なのは既存の Node.js と Git だけです。Ubuntu で作成する場合は、既存の `/usr/bin/python3`（標準 `ctypes`）と `renameat2(RENAME_NOREPLACE)` に対応した環境も必要です。Windows では Python は不要です。

業務リポジトリや個人用の台帳・設定は使いません。Orca や Copilot の起動・認証・モデル照会・推論、通信、公開は行いません。`--orca` や `--select-model` は付けず、Git のステージ・コミット・プッシュもしません。

## 1. 架空の入力を用意する

OS の一時ディレクトリが、配布フォルダや Git 作業ツリーの外にある、共有・同期されていないローカルの場所であることを確認します。不明なら実行しません。次のブロックは PowerShell と bash で共通です。

```text
node -e '
const fs = require(`node:fs`), os = require(`node:os`), {join} = require(`node:path`);
const {execFileSync} = require(`node:child_process`);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
Object.assign(env, {GIT_CONFIG_NOSYSTEM: `1`, GIT_CONFIG_GLOBAL: process.platform === `win32` ? `NUL` : `/dev/null`});
const tmp = fs.mkdtempSync(join(fs.realpathSync.native(os.tmpdir()), `owc-trial-`));
const repos = [`TrialClient`, `TrialServer`].map(name => join(tmp, name));
for (const dir of repos) { fs.mkdirSync(dir); execFileSync(`git`, [`init`, `--quiet`, `--template=`], {cwd: dir, env}); }
console.log([join(tmp, `Private`), `TrialAtlas`, `trial-local-model`, ...repos].join(os.EOL));
'
```

エラーなく5行が表示されたら、上から順に **非公開ルート、製品 ID、Worker モデル ID、Git ルート1、Git ルート2** として控えます。非公開ルートは末尾が `Private` の絶対パスです（既定値を選ばない）。`trial-local-model` は台帳記入用の架空 ID で、利用できるモデルを示しません。2つの Git リポジトリは空のままで使えます。

## 2. プレビュー → 作成 → 再実行拒否を確認する

終了コードを確認するには、各コマンドの直後に PowerShell なら `$LASTEXITCODE`、bash なら `echo $?` を実行します。

1. **プレビュー**：`node ./tools/init.mjs --dry-run` を実行します。質問に5行を1行ずつ入力し、最後に空行を送ります。`プレビュー:` の保存先が控えた非公開ルートの `Projects/TrialAtlas` で、`--- PROJECT.md ---` と `--- REPOSITORIES.md ---` の全文に架空の入力が反映され、`ドライラン: 書き込みませんでした。` が表示されます。終了コードは `0`。`Private` フォルダはまだありません。
2. **作成**：`node ./tools/init.mjs` を実行し、同じ5行と最後の空行を入力します。プレビューの保存先、モデル ID、`Git:` の2件が一致する場合だけ `yes` を入力します。空のリポジトリなので `ベース: 未確認` は正常です。`台帳2枚を作成しました。`、終了コード `0`、保存先の `PROJECT.md` と `REPOSITORIES.md` を確認します。
3. **再実行**：もう一度 `node ./tools/init.mjs` を実行し、同じ非公開ルートと `TrialAtlas` だけを入力します。モデル ID を聞かれる前に `初期化できません: 製品フォルダは既に存在します:` と `上書き・統合はしません。` が表示され、終了コード `1` になります。既存の台帳2枚が変わっていなければ試用は完了です。

表示・パス・終了コードが想定と違う場合は次へ進まず、入力待ちなら `Ctrl+C` で止めます。上書きや手動補完はせず、試用フォルダも削除する必要はありません。