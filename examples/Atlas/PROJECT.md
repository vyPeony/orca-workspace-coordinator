# プロジェクト台帳

> Atlas の架空の記入例です。値や照合結果は説明用であり、実運用への転記・起動・再利用には使いません。

導入時にコピーするのは空欄の `PROJECT.md` と `REPOSITORIES.md` のみです。以下は入力後の見本で、実値は配布物・業務ソースと重ならない個人領域だけに記録します。

| 項目 | 記入例 |
| --- | --- |
| `projectId` | `atlas` |
| 個人領域ルート（絶対パス） | `D:\ExamplePersonal` |
| プロジェクト領域（絶対パス） | `D:\ExamplePersonal\Projects\Atlas` |
| `workerModelId`（Worker 起動時の要求モデル ID の正本） | `example-model-id`（架空。起動には使わない） |
| モデルの固定が必須か（必須／不要） | 未確認 |
| 対象 | `atlas-api`、`atlas-web` のステータス表示。タスクごとに対象 repo と Workspace を明示する |
| 対象外 | 他プロジェクト、認証基盤、共有インフラの変更 |
| OWC 配布物の取得版 | 未確認 |
| Bot に適用した規則版（SOUL） | 未確認 |
| 適用した規則への手動差分の有無 | 未確認 |

- repo・Workspace の対応は [リポジトリ台帳](REPOSITORIES.md)、構成が複雑な場合のみ、[構成メモ](ARCHITECTURE.md) を追加する。
- `Tasks/active/`、`Tasks/completed/`、`Tasks/archived/` に状態別のタスク票を置く。ここでは [進行中のタスク票](Tasks/active/TASK-001-status-banner.md) がある。作業の正本はこのタスク票であり、Task Folder や Bot の会話ではない。
- 重要な判断は [判断票](Decisions/DECISION-001-status-source.md) に残す。`Knowledge/`、`References/`、`Outputs/` は必要なときだけ作る。
- 実運用の要求モデルの正本は `PROJECT.md` の `workerModelId` のみ。タスク票には各起動時の要求値と観測した実効値を記録する。既定値の継承は前提にしない。実効値が不明または要求値と違う場合は未解決事項として残す。
- 公開側には実名、個人パス、業務情報、社内リンク、鍵、実設定、会話、メモリ、履歴、生ログを載せない。秘密値は個人用台帳にも転記しない。
