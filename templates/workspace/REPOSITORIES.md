# リポジトリ台帳

[プロジェクト台帳](PROJECT.md) と同じディレクトリに置く。登録済みの Workspace と実際のメンバーを照合し、Workspace ID と repo ID を取り違えない。同じ repo が異なる Workspace のメンバーであれば、対応ごとに行を分ける。

| repo ID | member ID | member 名 | repo の絶対パス | Workspace ID | 実行環境 | Worktree セレクター | 既定のベースブランチ | 役割 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 未確認 | 未確認 | | | 未確認 | 未確認 | 未確認 | 未確認 | |

- 既存 Workspace の Worktree セレクターは Orca が返した値を実行環境と対で記録する（`address.worktree` があればその値）。ID やパスから推測して作らない。操作に必要な値が空欄・例示値・未確認なら、作成・起動・再利用しない。
- ベースブランチは repo ごとに確認する。実際に使った分岐元と開始 SHA はタスク票に残す。タスク固有の Worktree をこの表の repo パスに上書きしない。
- 対象に含める repo と Workspace をタスク票に明示する。調査だけなら既存の作業場所を読み取り、Worktree を作らない。台帳は業務 repo や Task Folder に置かない。
