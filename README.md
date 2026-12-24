# Orca Workspace Coordinator

自分の Windows 11 環境で、Orca Bot と GitHub Copilot を使って複数のリポジトリを扱うためのテンプレートと運用メモです。製品ごとに Bot を一つ用意し、作業の続きは会話履歴に頼らず、手元の Markdown 台帳と Git からたどれるようにします。

**自分の環境間で同じ手順とひな形を使うために公開しています。** 外部からの Issue や Pull Request は受け付けていません。ライセンスは設定していません。

## インストール

専用のインストーラーはありません。配布物を取得し、台帳を2枚コピーして、対象の Bot に必要な規則だけを追加します。`npm install` や常駐サービスの登録は不要です。

### 1. 配布物を取得する

GitHub の **Code → Download ZIP** から取得し、新しいフォルダに展開します。Git を使う場合は、業務リポジトリと個人用の台帳の外で PowerShell を開き、次を実行します。

```powershell
git clone https://github.com/vyPeony/orca-workspace-coordinator.git
git -C orca-workspace-coordinator rev-parse HEAD
```

取得したコミットを控えます。ZIP の場合も、取得元のコミットを確認しておくと更新時に差分を比較できます。

| 保存場所 | 置くもの |
| --- | --- |
| 配布フォルダ | この README、未記入のテンプレート、確認用ツール |
| 本人だけが使う非公開フォルダ | 記入済みの台帳、タスク票、判断記録、成果物、設定の控え |
| 開発用の作業場所 | 業務リポジトリと案件ごとの Git Worktree |

この3か所は互いに入れ子にせず、リンクでもつなぎません。業務リポジトリには管理用ファイルを追加せず、`.gitignore` や `.git/info/exclude` も変更しません。

### 2. Orca と Copilot を確認する

Orca Desktop を起動し、GitHub Copilot CLI を有効にして本人のアカウントでサインインします。必要な AI 契約は GitHub Copilot のみです。PowerShell で `Get-Command orca,copilot,git,rg` を実行し、意図したツールを参照していることを確認します。

```powershell
orca skills installed
orca skills install --skill orchestration --dry-run
```

この段階では導入先と競合を確認するだけです。導入済みなら再インストールしません。未導入なら [Windows 導入手順](docs/setup.md) に沿って対象を確認し、他の Agent に影響する場合は `orca skills get orchestration --full` で手順を読むだけにします。

### 3. 製品の台帳を作る

非公開フォルダに製品ごとの空フォルダを作り、次の2枚を同名でコピーします。**記入するのはコピー先だけです。**

- [PROJECT.md](templates/workspace/PROJECT.md)：製品 ID、個人領域の絶対パス、対象範囲、Worker のモデル ID と固定の要否、配布物の取得版を記録します。
- [REPOSITORIES.md](templates/workspace/REPOSITORIES.md)：Orca に登録したリポジトリと Workspace の対応、パス、ベースブランチ、資料の場所を記録します。

[Atlas の記入例](examples/Atlas/) は架空のデータです。実際の案件が始まったら [タスク票](templates/workspace/TASK.md) を個人領域の `Tasks/active/` に案件名でコピーします。

### 4. 製品専用の Bot に反映する

Orca で対象の Bot を選び、Agent を GitHub Copilot、`Who can ask` を本人のみに設定します。変更前の設定と既存の `SOUL.md` は非公開フォルダに控えます。

[Bot 用テンプレート](templates/bot/SOUL.md) と既存の規則を比較し、製品名と個人領域のパスを指定して、必要な段落だけを統合します。新しい会話で「ツールを使わず、対象の製品名と個人領域の場所だけ答えて」と確認し、合っていれば適用した規則の版を `PROJECT.md` に記録します。

**モデルの指定と固定は別です。** [モデル一覧の確認](docs/model-check.md)には任意で Node.js を使えますが、一覧への掲載は固定の証明になりません。固定が必須なら、指定外のモデルを最初の推論前に拒否できると確認するまで Worker を自律起動・再利用しません。

## 更新

1. 進行中の案件の次の作業をタスク票に残し、個人用の台帳と対象 Bot の規則を非公開の場所にバックアップします。
2. 旧版は残したまま、新版の ZIP を別フォルダに展開します。Git の場合も、使用中のフォルダを直接更新せず、別の空フォルダに Clone します。
3. 前回適用したテンプレート、現在の個人版、新版の3つを比較します。必要な差分だけを手動で反映し、記入済みの台帳や `SOUL.md` を新版で上書きしません。
4. 対象の製品と作業場所を再確認します。`PROJECT.md` の「取得版」と「Bot に適用した規則版」は別々に更新します。新版を取得しただけなら規則版は変えません。

問題があれば旧版のフォルダに戻し、Bot の規則は今回変更した部分だけを戻します。更新後に進んだ作業や個人メモは巻き戻しません。詳しくは [更新と復旧](docs/update.md) を参照します。

## アンインストール

ZIP を展開しただけなら、個人データが入っていないことを確認し、展開先を削除すれば完了です。Bot や Skill に反映した場合は、先に以下を行います。

1. 新しい依頼を止め、進行中の Worker の状態、未完了の作業、成果物の場所をタスク票に残します。
2. 対象 Bot の `SOUL.md` を導入前の控えと比較し、この運用のために追加した規則だけを外します。変更した権限を元に戻し、その後の個人編集は残します。
3. `orchestration` Skill は、今回新たに導入し、他の Bot や Agent が使っていない場合だけ管理画面で解除します。`orca skills installed` で結果を確認します。導入元や共有状況が不明なら残します。
4. 対象 Bot が配布物を参照していないことを確認します。Clone した場合は、配布フォルダ内で `git status --short -uall` を実行し、未コミットの変更を確認します。未送信のコミットや Git の管理外のファイルも含め、必要なものを退避してから配布フォルダだけを削除します。

**個人用の台帳、成果物、Bot の履歴、業務リポジトリ、Worktree は削除しません。** Orca、Copilot CLI、Git、Node.js もそのまま残します。

## 運用・検証メモ

[解説資料の目次](docs/README.md) から目的別に探せます。初回は [Atlas の案件をたどる](docs/walkthrough.md) で、台帳と Git から作業を再開する流れを確認できます。

- [日常運用と会話消失時の復旧](docs/operations.md) · [権限とデータの扱い](docs/security.md)
- [設計](docs/architecture.md) · [Orca の版による違い](docs/research.md) · [モデル制御の判断](docs/decisions/001-policy-enforcement.md)
- [Ubuntu での検証結果](docs/validation-results.md) · [Windows 実機での確認手順](docs/validation.md) · [次の検証項目](docs/next.md)

Windows 11 と認証済み Copilot を組み合わせた実機検証は未完了です。Ubuntu の隔離環境で確認した範囲とは分けて記録しています。
