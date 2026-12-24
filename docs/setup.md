# Windows 11 導入・更新・撤回

## 1. 配布物を取得

繰り返し更新する場合は [README の Git 取得手順](../README.md) で専用コピーを一度だけ取得し、同じフォルダを使い続ける。開発用と兼用しない。ZIP は新しいフォルダに展開して使い、配布版を識別できるよう取得元を控える。インストーラーや追加 API キーは不要。

## 2. Orca と Copilot を確認

Orca デスクトップを起動。Settings → Agents で GitHub Copilot CLI を有効にして本人の契約でサインインする。外部連携・自動化は不要。PowerShell で `Get-Command orca,copilot,git,rg` の出所を確認する。同名の別製品なら実行しない。RTK は任意。以下は業務 repo 外で、一行ずつ。未対応ならその先の変更操作をせず、版差を記録する。

```powershell
orca --version
copilot --version
orca skills --help
orca skills install --help
orca skills list
orca skills get orca-cli
orca skills get orchestration --full
orca skills installed
orca skills install --skill orchestration --dry-run
```

list は同梱一覧で導入証拠ではない。dry-run の対象、リンク先、競合を確認。全エージェント対象になり得る。Copilot だけに絞る場合は help で認識される対象名を確認して `--agent` を試行・本番の両方に付ける。既存なら再導入不要。プロジェクト内、競合、不明な対象なら中止。`--local` と `--force` は使わない。**表示されたユーザー共通の変更を許容する場合だけ**次の先頭行を実行する。

```powershell
orca skills install --skill orchestration
orca skills installed
orca orchestration worker-start --help
orca worktree create --help
orca agent models --agent copilot --json
```

直後に `$LASTEXITCODE` を確認。作業場所を選んだ後の個別照会には [読み取り専用チェック](model-check.md) も使える。終了コードが 0 で、JSON の `ok` が `true`、対象 Agent と成功結果の ID が一致するときだけ候補にする。`error.data.models` に希望 ID があっても利用可能とは判定しない。形式不明・認証不足なら未確認で止める。

変更前後の差と Copilot 側の Skill の認識を新規会話で確認する。`installed` 非対応なら画面と dry-run 先の既存ファイルを確認し、不明なら `get` の閲覧まで。Skill の共通導入が他の利用環境に影響する場合はインストールせず、`get` の参照に留める。モデルは表示名でなく一覧の利用可能な ID を採用する。実効値は起動後に別途確認。

## 3. 個人領域を作る

初回は [対話式の初期化](initialize.md) で2枚を生成できる。生成済みなら以下のコピーは不要。Orca の登録先とモデルの照合、Bot への反映は別に行う。

### 手動でコピーする場合

エクスプローラーで配布・業務ツリー外の任意の非公開ルートに `Projects\Atlas` を新規作成（Atlas は架空名）。同期・共有対象外か確認。`templates\workspace` から PROJECT.md と REPOSITORIES.md（必要な場合だけ ARCHITECTURE.md）を空の製品フォルダへコピー。既存なら上書きせず差分を手動統合する。

- PROJECT のパス、projectId、workerModelId、モデル固定の要否、取得版を記入。固定必須の場合、事前拒否を実証するまで自律起動しない。Orca の Add project で対象のみ登録。複数なら非 Git 親を選ぶか Project Settings → Repositories & folders → Add で追加。repo ごとの Remote / Base branch と共有物を確認する。
- REPOSITORIES に ID、パス、ベース、資料の場所を記入。ID 不明時のみ、他製品のない検証環境で `orca project list --json`、`orca repo list --json`、`orca worktree ps --json` から対応を確認。正確なセレクターも控える。個人領域はメンバーにしない。
- Tasks\active・Tasks\completed・Tasks\archived、Decisions、Knowledge、References、Outputs は必要時のみ作成。TASK.md と DECISION.md は案件名で新規コピーする。実値は配布元に書き戻さない。

## 4. Bot に反映

Orca の Bots で製品専用 Bot を作成または選択し、設定で Copilot を指定。選べない場合は版と認証を確認し、他社エージェントで代用しない。Who can ask は本人のみ。自動巡回を使わない。権限は [安全運用](security.md) を読んで本人が選ぶ。

対象 Bot のフォルダを Orca 側で確認し、既存 SOUL.md を外部の非公開バックアップへ退避コピー。`templates\bot\SOUL.md` の内容を比較し、製品名と絶対パスを置換して必要な段落だけ既存ファイルに追記・統合する。Worker 起動引数の山括弧は変数の説明で、固定値にしない。新規 Chat で「この製品名と個人領域の場所だけ答えて。ツールは使わないで」と照合し、[再検証](validation.md) へ。

## 更新と撤回

専用 Clone の `Update.cmd` を使う。更新のたびに初期化や Bot への再反映はしない。ZIP 利用時や旧版への切り戻しは [更新手順](update.md) を参照。

撤回時は新規依頼を止め、後から加えた変更を残して追記だけ戻し、元の権限にして新規 Chat で確認。Skill は導入前との差分だけを対象に管理画面で解除、または新設と確認できたリンクと共有コピーを他エージェントの利用がない場合に限り退避して installed を再確認。不明なら触らない。配布フォルダを外しても台帳・成果物・Worktree は削除しない。
