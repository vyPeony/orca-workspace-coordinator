# タスク票 — ステータス表示の追加

> Atlas の架空の記入例です。値や照合結果は説明用であり、実運用への転記・起動・再利用には使いません。

これは進行中のタスク票の記入例です。完了・保管時は同じファイルを `Tasks/completed/`・`Tasks/archived/` に移し、状態欄も更新します。未取得の値は `未確認`、該当しない値は `対象外` と記録します。

## 目的・完了条件・状態

- タスク票 ID: `TASK-001`（Orca Task ID とは別）
- `projectId`: `atlas`（[プロジェクト台帳](../../PROJECT.md)）
- 目的: API の公開ステータスを UI に表示する。
- 状態: `active`（保管先: `Tasks/active/`）
- 対象 Workspace と選択メンバー: `ws-atlas` の `api`（`atlas-api`）と `web`（`atlas-web`）のみ（[リポジトリ台帳](../../REPOSITORIES.md)）。
- 許可された操作・対象外: 対象の契約確認、UI 実装、テストのみ。対象外の repo の変更、Push、削除は行わない。
- 完了条件:
  - [ ] `atlas-api` の契約テストでステータス応答を確認する。
  - [ ] `atlas-web` で正常時と取得失敗時の表示を確認する。
  - [ ] 両 repo の変更と検証結果を個人領域の成果物欄から参照できる。

## 作業場所・起動記録

- 実行環境: `local`
- Run ID: `run-example-01`
- Worktree セレクター: 未確認（未確認のまま起動・再利用しない。手作りしない）
- Task Folder（絶対パス）: `D:\ExampleWork\Tasks\task-001`

| repo ID | 分岐元 | 開始 SHA | 作業ブランチ | Worktree（絶対パス） | Workspace ID |
| --- | --- | --- | --- | --- | --- |
| `atlas-api` | `main` | `1111111111111111111111111111111111111111` | `task/001-status` | `D:\ExampleWork\Tasks\task-001\api` | `ws-atlas` |
| `atlas-web` | `develop` | `2222222222222222222222222222222222222222` | `task/001-status` | `D:\ExampleWork\Tasks\task-001\web` | `ws-atlas` |

調査のみの場合は Worktree・作業ブランチを `対象外` とし、読み取りに使った絶対パスと参照したブランチ・SHA を残す。

| Worker ID | Orca Task ID | Dispatch ID | Session ID | 起動時の要求モデル ID | 観測した実効モデル ID | 照合結果 |
| --- | --- | --- | --- | --- | --- | --- |
| `worker-example-01` | `task-example-01` | `dispatch-example-01` | `session-example-01` | `example-model-id` | `example-model-id` | 起動後の表示で一致を確認（架空例） |

起動ごとに、当時の要求と観測を記録する。次回の要求モデルは[プロジェクト台帳](../../PROJECT.md) を照合し、この履歴の値を使い回さない。モデルが不明・不一致なら照合結果と未解決事項に残し、既定値で補わない。

## 再割当前の完了記録

- Run / Task / Dispatch / 完了通知 ID: `run-example-01` / `task-example-01` / `dispatch-example-01` / `msg-example-01` ｜ 成否と要約: 調査成功。API の応答契約を確認 ｜ 検証根拠・保存先: [判定根拠](../../Decisions/DECISION-001-status-source.md) と API 原資料を照合 ｜ 未解決・次手: 失敗時の文言を決める ｜ 後続 Dispatch: 未確認

## 再開用メモ

- 到達点: API の応答契約を確認済み。UI とテストは未着手。
- 未解決: API 取得失敗時の文言は未決定。
- 次の一手: 対象 repo・Workspace・Worktree のパス、各作業ブランチと開始 SHA、未保存の変更の有無を照合する。開始 SHA は作業開始時の基点であり、現在の `HEAD` と同一とは限らない。その後、失敗時の文言を決めて UI のテストを追加する。会話や Session ID を復元できなくても、この欄から再開できるよう更新する。
- 成果物: 現時点では未作成。作成後の予定先はプロジェクトルート基準の `Outputs/TASK-001/verification.md`。検証結果、変更の参照先、関連する[ステータス判定の判断票](../../Decisions/DECISION-001-status-source.md) をここに記録する。

## 削除可否と保護

- Task Folder: 削除不可。タスク進行中。
- Worktree: `atlas-api`、`atlas-web` とも削除不可。未保存の変更・未退避のコミット・必要な成果物がないか確認し、必要なものを退避するまでは保護する。
- 作業ブランチ: `atlas-api`、`atlas-web` とも削除不可。取り込みまたは必要なコミットの保全を repo ごとに確認する。
- 削除可否の確認根拠: 未確認。片付けの許可なし。
- タスク票・判断票・成果物の正本: Task Folder の外で保護する。片付け前に対象ごとの削除可否と確認根拠を更新し、不明なら削除しない。
