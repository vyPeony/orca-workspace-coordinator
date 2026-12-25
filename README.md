# Orca Workspace Coordinator

自分の Windows 11 環境で、Orca Bot と GitHub Copilot を使って複数のリポジトリを扱うためのテンプレートと運用メモです。製品ごとに Bot を一つ用意し、作業の続きは会話履歴に頼らず、手元の Markdown 台帳と Git からたどれるようにします。

**自分の環境間で同じ手順とひな形を使うために公開しています。** 外部からの Issue や Pull Request は受け付けていません。ライセンスは設定していません。

## Windows で使う操作は3つ

| いつ | ダブルクリック | PowerShell での同じ操作 |
| --- | --- | --- |
| 初回案内・新しい製品の台帳を作る時 | `Setup.cmd` | `node ./tools/init.mjs --menu` |
| 新版を試す時 | `Update.cmd` | `node ./tools/update.mjs` |
| 直前の配布版に戻す時 | `Rollback.cmd` | `node ./tools/update.mjs --rollback` |

**いつもの更新は `Update.cmd` だけです。** 製品ごとに実行する必要はありません。台帳の作り直し、Bot の再作成、Skill の再導入も不要です。更新と復旧のボタンは Git で取得した専用コピーで使います。Windows 実機での確認状況は [検証記録](docs/validation-results.md) を参照してください。

## インストール

### 1. 最初の1回だけ Git で取得する

自動操作には **Node.js 22.0.0 以上と Git 2.50.0 以上の正式版**が必要です。[動作条件と検証範囲](docs/runtime-requirements.md)を確認してください。業務リポジトリと個人用の台帳の外で PowerShell を開きます。開発用の Clone がある場合も、試用には別のフォルダを使います。

```powershell
git clone https://github.com/vyPeony/orca-workspace-coordinator.git
Set-Location orca-workspace-coordinator
```

このフォルダを次回以降も使います。`npm install`、管理者権限、常駐サービスの登録は不要です。GitHub から ZIP を展開するだけでも台帳は作れますが、[更新は別フォルダへの展開](docs/update.md)になります。

| 保存場所 | 置くもの |
| --- | --- |
| 配布フォルダ | この README、未記入のテンプレート、確認用ツール |
| 本人だけが使う非公開フォルダ | 記入済みの台帳、タスク票、判断記録、成果物、設定の控え |
| 開発用の作業場所 | 業務リポジトリと案件ごとの Git Worktree |

この3か所は互いに入れ子にせず、リンクでもつなぎません。業務リポジトリには管理用ファイルを追加せず、`.gitignore` や `.git/info/exclude` も変更しません。

### 2. Orca と Copilot を確認する

**環境の一括診断**：下記のツールの出所を確認したら、配布フォルダの `Doctor.cmd`（または `node ./tools/doctor.mjs`）で必要な対応だけを確認できます。版と判定は `node ./tools/doctor.mjs --details` で表示します。[診断](docs/setup.md#一括診断) は設定を変更しません。照会に失敗した場合は、再インストールせず Orca Desktop の起動と接続を確認してください。

Orca Desktop を起動し、GitHub Copilot CLI を有効にして本人のアカウントでサインインします。必要な AI 契約は GitHub Copilot のみです。PowerShell で `Get-Command orca,copilot,git,rg` を実行し、意図したツールを参照していることを確認します。

[初期設定チェック](docs/setup.md#初期設定チェック) は、Orca の一覧から `orchestration` と指定した製品 Bot だけを照合します。導入済みの Skill は再導入せず、未検出でも公式ガイドの閲覧に留めます。

### 3. 製品の台帳を作る

`Setup.cmd` を開き、Enter または `1` でオフライン手入力を選びます。保存先、製品 ID、Worker のモデル ID、対象リポジトリのパス（1行に1件）を入力し、パスの入力を空行で終えます。保存先と対象を確認し、`yes` で作成します。保存せず全文を見るなら `2` です。

必要なときだけ、`3` で環境診断、`4` で入力した Git ルートの Orca 登録照合、`5` で登録照合とモデル選択に進めます。`4` はモデル ID を手入力し、`5` は Copilot または Codex を選んでその Agent のモデルだけを照会します。どちらも `yes` で保存します。Orca が未導入、または照会に失敗した場合は `1` で再開できます。引数なしの `node ./tools/init.mjs` は従来どおりメニューを表示せず、オフライン手入力を始めます。

同じ親フォルダの下に複数の Git リポジトリがある場合は、`6` で一覧から選んでまとめて照合できます。**既存の台帳に追加する場合は、現在の非公開ルートと製品 ID を指定してください。** 差分を見て、保存せずに終了するには確認時に Enter を押します。`7` は直近の一括追加を取り消す操作です。配布物を戻す `Rollback.cmd` とは異なります。

[初期化の手順と自動入力の範囲](docs/initialize.md)を確認してください。初期化だけでは Worker は起動しません。Node.js を使わない場合は、非公開の `Projects` の下に製品ごとの空フォルダを作り、次の2枚を同名でコピーします。**記入するのはコピー先だけです。**

- [PROJECT.md](templates/workspace/PROJECT.md)：製品 ID、個人領域の絶対パス、対象範囲、Worker のモデル ID、固定の要否、取得版を記録します。初期化時はモデル固定を「必須」とします。
- [REPOSITORIES.md](templates/workspace/REPOSITORIES.md)：Orca に登録したリポジトリと Workspace の対応、パス、ベースブランチ、資料の場所を記録します。

[Atlas の記入例](examples/Atlas/) は架空のデータです。実際の案件が始まったら [タスク票](templates/workspace/TASK.md) を個人領域の `Tasks/active/` に案件名でコピーします。

### 4. 製品専用の Bot に反映する

既存の製品 Bot を優先します。チェックで Agent と一時停止の状態に問題がなければ、再設定は不要です。`Who can ask` が本人のみかは画面で確認し、違う場合は変更せずに止めます。規則の初回反映前に設定と既存の `SOUL.md` を非公開フォルダに控えます。反映済みなら再度貼り付けません。

[Bot 用テンプレート](templates/bot/SOUL.md) と既存の規則を比較し、製品名と個人領域のパスを指定して、必要な段落だけを統合します。新しい会話で「ツールを使わず、対象の製品名と個人領域の場所だけ答えて」と確認し、合っていれば適用した規則の版を `PROJECT.md` に記録します。

**モデルの指定と固定は別です。** [モデル一覧の確認](docs/model-check.md)には任意で Node.js を使えますが、一覧への掲載は固定の証明になりません。固定が必須なら、指定外のモデルを最初の推論前に拒否できると確認するまで Worker を自律起動・再利用しません。

## 更新

配布フォルダで `Update.cmd` を実行します。GitHub の `main` を確認するため通信します。変更の確認だけなら `node ./tools/update.mjs --check` を使います。新しい配布版は GitHub で公開した時点の内容で、Windows 検証済みのリリースとは限りません。

- **変更なし、または説明資料・ツールだけが変わった場合**：ここで終了します。既存の台帳は触りません。
- **テンプレートや Bot 規則が変わった場合**：既存製品にも必要な差分だけを確認します。自動上書きはしません。
- **直前の版に戻したい場合**：`Rollback.cmd` を使います。個人データや後から変更した Bot の設定は巻き戻しません。

[更新・復旧の詳細と停止時の対処](docs/update.md)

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
