# タスク票 — ステータス表示の追加

必要時に個人領域の `Projects/Atlas/Tasks/active/TASK-001-status-banner.md` のように別名でコピーする。完了・保管時は同じファイルを `Tasks/completed/`・`Tasks/archived/` に移し、状態欄も更新する。以下は架空例。会話を参照せずに再開できるよう、未取得の値は `未確認`、該当しない値は `対象外` と記録する。

## 目的・完了条件・状態

- タスク票 ID: `TASK-001`（Orca Task ID とは別）
- `projectId`: `atlas`（コピー後の `../../PROJECT.md`）
- 目的: API の公開ステータスを UI に表示する。
- 状態: `active`（保管先: `Tasks/active/`）
- 対象: `ws-atlas` の `atlas-api` と `atlas-web` のみ（コピー後の `../../REPOSITORIES.md`）。
- 完了条件:
  - [ ] `atlas-api` の契約テストでステータス応答を確認する。
  - [ ] `atlas-web` で正常時と取得失敗時の表示を確認する。
  - [ ] 両 repo の変更と検証結果を個人領域の成果物欄から参照できる。

## 作業場所・起動記録

- 実行環境 / Run ID / 正確な Worktree セレクター: `local` / `未確認` / `未確認`（起動前に照合。手作りしない）
- Task Folder（絶対パス）: `D:\ExampleWork\Tasks\task-001`

| repo ID | 分岐元 | 開始 SHA | 作業ブランチ | Worktree（絶対パス） | Workspace ID |
| --- | --- | --- | --- | --- | --- |
| `atlas-api` | `main` | `1111111111111111111111111111111111111111` | `task/001-status` | `D:\ExampleWork\Tasks\task-001\api` | `ws-atlas` |
| `atlas-web` | `develop` | `2222222222222222222222222222222222222222` | `task/001-status` | `D:\ExampleWork\Tasks\task-001\web` | `ws-atlas` |

調査のみの場合は Worktree・作業ブランチを `対象外` とし、読み取りに使った絶対パスと参照したブランチ・SHA を残す。

| Worker ID | Orca Task ID | Dispatch ID | Session ID | 要求モデル ID | 実効モデル ID | 照合結果 |
| --- | --- | --- | --- | --- | --- | --- |
| `worker-example-01` | `task-example-01` | `dispatch-example-01` | `session-example-01` | `example-model-id` | `example-model-id` | 起動後の表示で一致を確認（架空例） |

起動ごとに行を追加する。モデルが不明・不一致なら照合結果と未解決事項に残し、既定値で補わない。

## 再開用メモ

- 到達点: API の応答契約を確認済み。UI とテストは未着手。
- 未解決: API 取得失敗時の文言は未決定。
- 次の一手: 対象 repo・Workspace・Worktree のパス、各作業ブランチと開始 SHA、未保存の変更の有無を照合する。開始 SHA は作業開始時の基点であり、現在の `HEAD` と同一とは限らない。その後、失敗時の文言を決めて UI のテストを追加する。会話や Session ID を復元できなくても、この欄から再開できるよう更新する。
- 成果物: 現時点では未作成。作成後の予定先はプロジェクトルート基準の `Outputs/TASK-001/verification.md`。検証結果、変更の参照先、関連する判断票の所在をここに記録する。

## 削除可否と保護

- Task Folder: 削除不可。タスク進行中。
- Worktree: `atlas-api`、`atlas-web` とも削除不可。未保存の変更・未退避のコミット・必要な成果物がないか確認し、必要なものを退避するまでは保護する。
- 作業ブランチ: `atlas-api`、`atlas-web` とも削除不可。取り込みまたは必要なコミットの保全を repo ごとに確認する。
- タスク票・判断票・成果物の正本: Task Folder の外で保護する。片付け前に対象ごとの削除可否と確認根拠を更新し、不明なら削除しない。
