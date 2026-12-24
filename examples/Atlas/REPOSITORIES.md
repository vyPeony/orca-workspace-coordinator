# リポジトリ台帳

> Atlas の架空の記入例です。値や照合結果は説明用であり、実運用への転記・起動・再利用には使いません。

[プロジェクト台帳](PROJECT.md) と同じディレクトリに置く。登録済みの Workspace と実際のメンバーを照合し、Workspace ID と repo ID を取り違えない。同じ repo が異なる Workspace のメンバーであれば、対応ごとに行を分ける。

| repo ID | member ID | member 名 | repo の絶対パス | Workspace ID | 実行環境 | Worktree セレクター | 既定のベースブランチ | 役割 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `atlas-api` | 未確認 | `api` | `D:\ExampleSource\Atlas\api` | `ws-atlas` | `local` | 未確認 | `main` | ステータス API と応答契約 |
| `atlas-web` | 未確認 | `web` | `D:\ExampleSource\Atlas\web` | `ws-atlas` | `local` | 未確認 | `develop` | ステータス表示 UI |

- この例では member ID とセレクターは未確認。実運用では Orca が返した正確なセレクター（`address.worktree` があればその値）を実行環境と対で記録し、必要な値が不足したまま作成・起動・再利用しない。
- ベースブランチは repo ごとに確認する。実際に使った分岐元と開始 SHA はタスク票に残す。タスク固有の Worktree をこの表の repo パスに上書きしない。
- 対象に含める repo と Workspace をタスク票に明示する。調査だけなら既存の作業場所を読み取り、Worktree を作らない。台帳は業務 repo や Task Folder に置かない。
