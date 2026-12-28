# Orca でできることと配布版の差

2026-12-24 調査。公開ガイドは更新される。取得時点の GitHub Latest は v1.4.321（12月23日 UTC）、比較した main は `61f93128e4b23fe8e9a1917c471de907563ab893`。タグの CLI 定義と開発中の実装を比較したもので、Windows 配布物での動作試験ではない。[1][6][10]

## Skill と Copilot

導入先と dry-run の公式説明は Skills ガイドを参照。[33]

`skills list` は同梱ガイド、`skills installed` は導入済みの発見結果。`get` で手順を読むだけでもよい。install は既定でユーザー共通領域にコピーし、検出したエージェントにリンクする。orchestration は分割・配置・監督・結果回収を教える手引きであり、CLI にない引数や権限を追加しない。Bot が読み込んだかは別に観察する。[4][16][17]

Bot の一般ガイドだけで Copilot 非対応とは決められない。要望 #50447 と Bot 対応 PR #45259 を区別する。[2][22][23]

Worker 起動設定、チャットの Assisted permissions、保存済み Arguments の一部転送は別々の変更で、マージだけでは手元の版の反映を保証しない。[24][25][26]

`agent models --agent copilot` で利用先の ID を確認する。起動ごとに `--model`、対応レベルを確認した場合のみ `--effort` を併用。`--terminal` とは併用不可。`--full --json` の要求と実効は Orca の起動記録で、プロバイダー内部の実行証明ではない。未知 ID の拒否・代替を一律には保証できない。未掲載・不一致・実効不明なら停止する。[5][14][32]

## 起動場所と Task Folder

`worker-start` の `current` は Coordinator の作業場所。任意の未登録ディレクトリを指定する `--cwd` や汎用 `--workspace-id` は確認できない。既存なら Orca が返した正確な `--worktree` セレクターを使い、`--repo` や作成用引数は付けない。`address.worktree` がある場合は環境と対で保存し、自作しない。[14][21]

Multi-Repo は共通ルートで起動するのが仕様。親で始まっただけでは障害と断定できない。単一 repo の場合と区別し、各子の Git ルートまで照合する。Project Settings → Repositories & folders の Remote / Base branch、または New workspace → Repos で個別指定できる。CLI の単一 `--base-branch` をメンバー別指定には使わない。[9][12]

**版差あり。** v1.4.321 の `worktree create` 定義に `--project` はあるが `--member` はない。調査した main では `--project` または `--project-host-setup` と繰り返し指定可能。`worker-start` 自体の引数ではない。省略して全件作成する代替は禁止。[11][12][14]

追記：[Windows の実測報告](validation-results.md)では 1.4.322 の CLI で `--member` を使用できた。対応開始版は未確定。対象環境の help と作成結果を確認する。

実装はローカルの Git メンバーだけを選別。明示的な `id:` を優先し、曖昧名は拒否。Git ルート型ではアンカー必須。通常フォルダ型では親の通常ファイルもリンクされ得る。Windows ではファイルリンクの権限エラー時にハードリンクを試す実装がある。元ファイルを変更し得るので共有物は編集しない。別ボリューム・権限・リンク先を確認する。[9][13][29]

## 一覧取得を減らす限界

|操作|境界|
|---|---|
|`repo show --repo id:…`|`repo.list` ではなく対象を付けた `repo.show` RPC。[19][31]|
|`worktree show --worktree …` / `worktree list --repo id:…`|CLI から RPC に条件を渡す。後者は通常の folder workspace を網羅しない。[18][21][30]|
|`bot work list --bot …`|Bot 単位。製品単位のアクセス制御ではない。[20]|
|`repo list` / `worktree ps`|前者に repo 条件、後者に project/repo 条件なし。期間・件数は境界にならない。取得後の Where-Object も全件取得後の処理。[18][19]|

限定 RPC もサーバー内部で他メタデータを読まない保証ではない。特に `--member` 解決は `project.list` と条件次第で repo 一覧を使う。選択範囲と列挙範囲は異なる。[13]

Bot の内部指示には一覧三種の確認と既存 Dispatch への継続がある。SOUL への委任例外はあるが、一覧指示を必ず上書きできる根拠はない。製品別 Bot と台帳は誤選択の軽減策。分離必須なら他製品を登録しない別の実行環境と OS 権限で隔離する。[3][15]

RTK には Copilot フックの承認要求と Windows での適用に関する別々の報告がある。今回の原因とは確定しない。再発時にのみ切り分ける。[7][27][28]

Copilot の利用可否は契約・組織ポリシーも確認する。[8]

## Sources

[1] https://orca.dev/docs
[2] https://orca.dev/docs/bots
[3] https://orca.dev/docs/bots/security
[4] https://orca.dev/docs/cli/reference
[5] https://orca.dev/docs/cli/orchestration
[6] https://github.com/stablyai/orca
[7] https://github.com/rtk-ai/rtk
[8] https://docs.github.com/en/copilot
[9] https://orca.dev/docs/model/multi-repo-projects
[10] https://github.com/stablyai/orca/releases/tag/v1.4.321
[11] https://github.com/stablyai/orca/blob/v1.4.321/src/cli/specs/worktree-create.ts
[12] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/specs/worktree-create.ts
[13] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/workspaces/worktree-project-members.ts
[14] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/specs/orchestration-worker-specs.ts
[15] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/main/bots/bot-preamble.ts
[16] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/specs/skills.ts
[17] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/skills/orchestration/SKILL.md
[18] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/specs/core.ts
[19] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/specs/repo.ts
[20] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/specs/bot.ts
[21] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/skills/guides/orca-cli/references/worktrees.md
[22] https://github.com/stablyai/orca/issues/50447
[23] https://github.com/stablyai/orca/pull/45259
[24] https://github.com/stablyai/orca/pull/55860
[25] https://github.com/stablyai/orca/pull/56242
[26] https://github.com/stablyai/orca/pull/56310
[27] https://github.com/rtk-ai/rtk/issues/3037
[28] https://github.com/rtk-ai/rtk/issues/2424
[29] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/main/runtime/workspaces/task-folder/task-folder-symlink.ts
[30] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/workspaces/worktree.ts
[31] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/projects/repo.ts
[32] https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/specs/agent-launch.ts
[33] https://orca.dev/docs/cli/skills

## 共通ルートの候補照会と取得範囲（1.4.322）

固定ソースの [CLI](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/cli/agents/agent-models.ts#L56-L103) は対象を解決し、作業場所 ID とホストを照会に使う。[実行先の検査](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/rpc/methods/preflight/workspace-agent-models.ts#L27-L35) では ID からパスを再解決できない場合と、パスが期待値に厳密一致しない場合に同じエラーを返す。Windows でどちらが発生したかは未確定。対象省略や子の候補による代用を避ける。

[起動記録の型](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/orchestration/workers/launch/worker-launch-observation.ts#L8-L21) は要求値と実効値が個別に欠け得る。限定照会でも CLI の完全応答には端末などの情報を含み得る。配布ツールは本文を保存しない。Orca 内部の他製品へのアクセス有無やモデルの固定はこの実装から保証できない。

### Linux 1.4.322 で観測したパスの違い

[隔離試験](validation-results.md) の X と Y の両方で、共通ルートの返却 ID には元の親フォルダのパスと Workspace の接尾辞が含まれた。一方、同じ ID の `worktree show` が返す `path` は作成先の `taskFolderRoot` と一致し、元の親とは異なった。

固定版では [ファイルシステム用の ID 解析](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/shared/worktree/id.ts#L116-L130) が接尾辞を除去する。[候補照会](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/session-tabs/chat/structured-session-workspace-scope.ts#L280-L317) が [ID からの行復元](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/workspaces/catalog/resolved-worktree-row.ts#L38-L67) に進むと、元の親と作成先を比較している可能性がある。内部の比較値は未観測のため原因の確定には至っていない。ID を書き換えたり元の親を代用したりしない。

同じ固定版の関数を Ubuntu 上で直接比較した。通常フォルダ型の架空の親から `getRuntimeFolderWorkspaceInstanceId` で ID を作り、同じ ID とメタデータを [mergeRuntimeFolderWorkspace](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/workspaces/catalog/runtime-folder-workspace.ts#L30-L51) と `resolvedWorktreeRow` に渡した。POSIX と Windows の両形式で、`taskFolderRoot` を省くと両方の path が元の親になった。別の作成先を設定すると、前者だけが作成先を返し、後者は元の親を返した。未使用の依存関数は呼ばれたら失敗する代替にした。これは関数単位の再現で、実機の RPC 内部を計測した結果ではない。

子の識別は別経路。[path セレクターの判定](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/workspaces/workspace-selectors.ts#L143-L166) は候補の worktree.path と照合する。親の taskFolderMembers に checkoutPath があるだけでは、その子が候補に含まれるとは限らない。

## 待機と停止の根拠（1.4.322）

Linux 配布版の help で worker-stop と send の指定方法を確認した。以下は同版の固定ソースに基づく。Windows での待機と本依頼の送信は[実機確認済み](validation-results.md)。停止と再作成は未実測。

- [起動と停止](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/cli/specs/orchestration-worker-specs.ts) では起動時に Task か指示が必要。待機だけの指示でも初回推論は発生する。[即時送信](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/cli/specs/orchestration-send-spec.ts) は処理中や完了済みの相手への送信を拒否できる。
- [実行時の観測](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/orchestration/workers/launch/worker-runtime.ts) の admitted は実行経路が報告した選択値。プロバイダー内部での固定は証明しない。
- [停止確定](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/orchestration/db/worker-dispatch/worker-dispatch-stop.ts) と [端末解放](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/orchestration/db/worker-terminal/worker-terminal-release.ts) を再照会する。停止要求の受理だけでは再作成しない。
- 「Worker stopped without reporting」は、完了報告を送らずにターンを終えたときの[通知](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/orchestration/workers/turn-stops/worker-turn-stop-wording.ts#L13-L18)。[休止の記録](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/runtime/orchestration/workers/turn-stops/worker-presence-report.ts#L127-L143)では resting になり得る。プロセス終了の通知は別にある。

## Worker の完了通知（Windows 配布版 1.4.322）

実機の `orca orchestration send --help` で、Worker が宛先を省略すると担当 Run に届き、`--type worker_done` には `--outcome succeeded` または `failed` が必須と確認した。照合を実施して差異を見つけた場合と、照合を実施できなかった場合は区別する。前者も作業自体は succeeded になり得る。受入には報告本文と成果の照合が別途必要。通常の返信は完了通知の代用にはならない。

## 共通ルートの候補照会を関数単位で再現（Orca 1.4.322）

Ubuntu の一時領域で、上記固定版の `structuredAgentCatalogTarget`、`resolveStructuredAgentCatalogWorkspacePath`、`readWorkspaceAgentModels` を組み合わせた。期待するパスは `mergeRuntimeFolderWorkspace`、ID から復元した行は `resolvedWorktreeRow` で作った。ホスト判定と登録情報の取得、Agent の導入状態、モデル一覧の読み取りは模擬応答を使った。

POSIX と Windows のパス各 1 組で、通常の親、X、Y、期待パスの相違、行なし、非ローカル、古いルート、ホスト解決失敗の 8 条件を比較した。固定版では通常の親だけが一覧の読み取りに進み、X と Y は resource_server_mismatch になった。一時的に候補照会の戻り値で taskFolderRoot があればその値を優先すると、X と Y もそれぞれの共通ルートで 1 回だけ読み取りに進んだ。残る 5 条件はいずれの実装でも読み取り 0 回。計 32 ケースで期待どおりだった。

比較時のパス一致条件は維持した。実際のホスト判定やプロバイダーには接続していない。これは上流側の修正候補を絞る模擬試験で、配布物や Windows 版への適用、実機での候補取得、X の子の識別は含まない。

## 上流の開発版での変更（1.4.324 との比較）

[1.4.324 の候補照会](https://github.com/stablyai/orca/blob/d785a30f152398afcc3be6f59f7c3c41b3a38d4c/src/main/runtime/session-tabs/chat/model-catalog-workspace-folder.ts#L49-L73) は ID から行を組み立てる。[開発版の同じ処理](https://github.com/stablyai/orca/blob/04a93730b7ab4273d3c7b64b961cf1947fd531c0/src/main/runtime/session-tabs/chat/model-catalog-workspace-folder.ts#L54-L84) には、フォルダのインスタンス ID なら対象の登録を引き直し、見つからない場合や WSL の UNC パスなら拒否する分岐がある。[上流のテスト](https://github.com/stablyai/orca/blob/04a93730b7ab4273d3c7b64b961cf1947fd531c0/src/main/runtime/workspaces/folder-session-identity-selector.test.ts#L63-L91) も選択したインスタンスの作成先と未登録 ID の両方を扱う。

Ubuntu で両版の ModelCatalogWorkspaceFolder と各版の共有関数を実行した。ホストと登録の応答を模擬し、POSIX と Windows のパスで X、Y、未登録、WSL、別ホスト、通常の親を比較した。各版 12 ケースで想定した差を確認した。X と Y は 1.4.324 で元の親、開発版で各作成先を返した。開発版では未登録、WSL、別ホストを拒否し、通常の親は従来どおりだった。

実機の CLI は 1.4.322。開発版の変更を含む配布版での実測は未確認。次回は対象版を確認して既存の X と Y で候補照会を行う。Server の独立した識別子が得られるかは別途確認する。

## メンバー専用 Git の識別と候補照会の区別

同じ開発版で、[パスによる作業場所の再照会](https://github.com/stablyai/orca/blob/04a93730b7ab4273d3c7b64b961cf1947fd531c0/src/main/runtime/workspaces/catalog/missed-checkout-refresh.ts#L21-L43) は、先に [登録済みのローカル Git から所有元を探す](https://github.com/stablyai/orca/blob/04a93730b7ab4273d3c7b64b961cf1947fd531c0/src/main/runtime/workspaces/catalog/local-checkout-owner.ts#L60-L111)。共通ルートのモデル候補の修正とは別の処理である。

Ubuntu の一時領域で Client と Server の Git を作り、各作業ツリーを X の下に配置した。開発版から抜き出した findLocalCheckoutOwner に checkout のパスを渡した。Git の管理ファイルは実物を使い、登録行、ローカルパスの比較、ファイルアクセスの範囲制限は試験用に用意した。

親フォルダだけ、親と Client、さらに Server を通常フォルダまたは別ホストの Git とした 4 条件では Server の所有元は得られなかった。Server を同じホストの Git とした場合だけ所有元が一致した。Client も登録した 4 条件で Client の所有元が一致した。この試験では Orca の登録を変更していない。独立登録後の Windows での worktree show やモデル照会の成功は保証しない。

## Orca 1.4.325 のソースタグ

[1.4.325](https://github.com/stablyai/orca/releases/tag/v1.4.325) の固定コミットで、上記の[登録先を引き直す処理](https://github.com/stablyai/orca/blob/baae60bf2c9fa34f072c8b6b7c4863ec8859c8cb/src/main/runtime/session-tabs/chat/model-catalog-workspace-folder.ts#L76-L82)と[回帰テスト](https://github.com/stablyai/orca/blob/baae60bf2c9fa34f072c8b6b7c4863ec8859c8cb/src/main/runtime/workspaces/folder-session-identity-selector.test.ts#L63-L91)を確認した。候補照会のクラス、ホストへの接続部分、該当テストの 3 ファイルは上記開発版と同じだった。

Ubuntu で 1.4.325 の候補照会クラスと共有関数を使い、上記の 12 ケースを再実行した。すべて期待どおりで、X と Y は別々の作成先を返した。登録とホストは模擬応答で、実際のモデル一覧は取得していない。Windows での合格判定には、同版で X と Y のそれぞれについて共通ルートと全メンバーが LISTED となり、probe が終了 0 になることを確認する。
