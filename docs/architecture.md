# 設計と運用の境界

Windows 11 で製品ごとに一つの Bot と一つの個人領域を割り当てる。実利用に必要な AI 契約は GitHub Copilot のみ。Ubuntu＋Codex は任意の予備試験であり、Copilot 固有の合格判定に使わない。Orca の会話が全消失しても作業を再開できることを成功条件とする。

```text
利用者 → Orca Bot (Coordinator / Copilot)
          ├─ 個人領域 → PROJECT.md / REPOSITORIES.md / Tasks / Decisions
          └─ Orchestration → Copilot Workers → 登録済み Workspace
                                             └─ Task Folder → 選択した各 repo の Worktree
```

配布物、個人領域、業務ソースは互いに入れ子にしない。Task Folder は作業用で台帳ではない。業務側に個人設定や管理ファイルを足さない。規則の詳細は [安全運用](security.md)。

## 分担とコスト

Coordinator は対象・完了条件を確定し、短問は直接回答。既存タスクの続きかを先に判定する。大量読解、比較、実装、ビルド、テスト、詳報だけを Worker に渡す。関連の強い変更は複数 repo でも一人に、独立案件だけ並列にする。調査だけなら既存の作業場所を読み取り、Worktree は不要。要点・根拠・残件・成果物の場所だけを戻し、全資料・履歴の再投入を避ける。節約効果は保証せず、同等作業の起動回数と実際の Credits 表示を比較する。

## 採用判断

- Markdown 約100件/repo なら、ディレクトリの役割と重要資料だけ登録し、原本を検索する。検索漏れの具体例が蓄積するまでは全件要約、複製、Embedding、ベクトル DB、RAG、常駐検索、独自 MCP は導入しない。
- 作業の正本は外部のタスク票。仕様は原資料、重要判断は Decisions。Bot の MEMORY.md は補助。内部 DB の読み書き、会話の独自保存、別セッション DB は不要。
- 公式 Skill 適用後も対象の取り違えが再現したら、まず設定と依頼文を修正。機械判定が必要になって初めて workspace.json や起動ラッパーを検討。Worktree 生成の自作、専用 GUI、独自ハーネスは保留。
