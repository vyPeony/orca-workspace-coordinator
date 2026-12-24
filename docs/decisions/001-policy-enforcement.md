# 001｜モデルの指定・検出・拒否を区別する

状態：運用原則を採用。技術的な強制手段は未決定。

## 背景

[初期報告](../validation-results.md) では既定設定の変更だけで希望モデルにならなかった。指定の成功は、すべての起動経路が禁止モデルを拒否する証拠にはならない。

## 判断

1. 通常利用の正本は製品ごとの PROJECT.md。票に残す要求値と実効表示は過去の観測で、次回の承認ではない。機械設定を採用する場合は正本を移し二重管理しない。
2. SOUL と Skill は行動指示。引数指定は漏れ防止、起動後照合は検出であり、初回の推論を防げない。ラッパーを任意に通すだけでは同じ限界がある。
3. 固定必須の運用では、新規・直接 CLI・画面・再試行・再開・既存端末・子 Worker で、最初の推論より前に不適合な要求が拒否されるか、その経路を無効にできることが必要。確認できない限り自律起動を許可しない。これは人が守る運用条件で、現時点でシステムが起動を遮断するわけではない。
4. 異常時、制御の書き換え、Full access、フックの不発、モデルの代替を含めて評価する。強制と両立しなければ権限縮小・環境分離を優先。提供側の内部モデルは起動記録だけでは証明しない。
5. 業務ツリー、Git 設定、他の IDE や通常の Copilot に管理上の変更を加えない。標準機能・既存拡張で足りれば独自 CLI やインストーラーは作らない。

## 起動経路別の判定（固定必須の Copilot Worker）

**全経路で自律実行不可。** 製品の `PROJECT.md` が指定するモデル以外を、最初の推論前に必ず拒否できる経路は確認できていない。既存の会話では今回の依頼に対する最初の推論を指す。以下は運用上の停止判断で、システムによる遮断を意味しない。

対象は Orca v1.4.321（`c1a350d99a4b432f682ab13b661423512e06d585`）。下記のソース調査と[隔離試験の記録](../validation-results.md)に基づく。Windows での保証ではない。

|経路|推論前の拒否|根拠と限界|自律実行|
|---|---|---|---|
|新規端末（画面・Orca CLI）|一律拒否のみ実証|Linux の新規 Copilot 端末で起動フックが全件拒否し、直後のプロセスは 0。許可モデルだけを通す試験ではなく、フック無効時の遮断も保証されない。|不可|
|直接 CLI・手入力|未保証|既存シェルからの直接実行は Orca の Agent 起動と区別する。手入力は端末送信用フックの対象外。任意のラッパーでは迂回を防げない。|不可|
|構造化 Chat|未保証|明示値による選択の置換やホスト初期値の適用は、許可外の拒否ではない。端末フックの結果は流用しない。|不可|
|再利用・追送|未保証|`--terminal` と `--model` は併用不可。既存 Chat への追送も含め、前回の一致は今回の送信前検査にならない。|不可|
|復旧・再開|端末の起動フック対象外、Chat は未保証|端末の復元・再開は新規起動の検査を通らない。会話消失時は[既存 Worker の状態確認](../recovery.md)にとどめ、再送・代替起動しない。|不可|
|再試行（`--retry-of`）|未保証|ローカルの条件付き継承は拒否機構ではない。リモート所有の Dispatch をこちらで再試行するとモデルは引き継がれない。|不可|
|子 Worker|未保証|Orca の[呼び出し元の追跡処理](https://github.com/stablyai/orca/blob/c1a350d99a4b432f682ab13b661423512e06d585/src/main/runtime/rpc/methods/orchestration/messaging/bot-recipient.ts#L141-L156)は親子関係を扱うが、子のモデル検査の証拠ではない。子の端末・Chat ごとに判定し、Copilot 内部のサブエージェントにも親の許可を転用しない。|不可|

判定を変えるには、対象経路で許可値のみが通り、不許可・未指定・競合・利用不可・制御の欠落や障害時には代替を含め推論要求が出ないこと、または経路自体が無効なことを確認する。無効な経路は引き続き使用しない。**Copilot の利用を伴う試験は別途、事前承認が必要。** 試験の承認だけでは自律実行を解禁しない。

## 再試行の注意（v1.4.321）

[起動処理](https://github.com/stablyai/orca/blob/v1.4.321/src/cli/orchestration/workers/worker-launch-handler.ts#L44-L107) はモデルを任意指定として扱う。未指定時に Copilot がどの値を最終選択するかはこの処理だけでは分からない。[CLI 定義](https://github.com/stablyai/orca/blob/v1.4.321/src/cli/specs/orchestration-worker-specs.ts#L49-L61) では、再試行時にモデルと effort の両方を省略し再試行先が対応する場合に引き継ぐ。ただしリモート所有の Dispatch をこちらで再試行すると Agent のみ維持される。既存会話への追送は再試行と区別し、継承を仮定しない。

## どの経路なら拒否できるか（v1.4.321 のソース調査）

|対象|確認した範囲|判断|
|---|---|---|
|ターミナルの新規 Agent|[公式 Plugin ガイド](https://github.com/stablyai/orca/blob/v1.4.321/src/cli/skills/guides/orca-plugin-authoring/references/host-api.md#L159-L174) と [起動処理](https://github.com/stablyai/orca/blob/v1.4.321/src/main/ipc/pty/spawn/spawn-agent-launch-plugin-hook.ts#L28-L63) では `agent.launch.before` でコマンドを検査し拒否可能。復元・再開時はこの処理を通らない。|新規端末だけの補助候補。エラーや時間切れは既定で通過し得るため `onError: deny` を指定した[模擬イベント](../validation-results.md)では例外・時間切れを拒否できたが、無効化すると実際の端末起動を止められなかった。[フック呼出処理](https://github.com/stablyai/orca/blob/v1.4.321/src/main/plugins/hooks/plugin-hook-dispatch.ts#L48-L61) は対象ハンドラーがないと入力をそのまま返す。|
|端末への送信・ツール|同ガイドの `agent.prompt.before` は Orca が端末に送る要求用。手入力は対象外。`agent.tool.before` の判定を待つのはこの版では Claude Code。|Copilot のツール拒否や、全 Chat の送信前拒否には使えると仮定しない。Copilot CLI 自身の Hooks とは別の API。|
|構造化 Chat Worker|[配置](https://github.com/stablyai/orca/blob/v1.4.321/src/main/runtime/rpc/methods/orchestration/worker/start/placement/worker-placement-topology.ts#L135-L168) と [セッション作成](https://github.com/stablyai/orca/blob/v1.4.321/src/main/runtime/rpc/methods/orchestration/structured-workers/orchestration-structured-worker-session.ts#L133-L185) では明示モデルでモデル選択を置換。未指定ならホストの新規 Chat 用初期値を使う経路がある。[初期値処理](https://github.com/stablyai/orca/blob/v1.4.321/src/shared/native-chat/input/session-options/native-chat-session-option-defaults.ts#L72-L111) は Agent ごとの設定を参照する。|Bot の現在の会話モデルを継承する前提を置かない。Copilot が最終的に何を選ぶか、端末用フックがこの経路を覆うかは未確認。|
|起動記録|[起動設定の記録](https://github.com/stablyai/orca/blob/v1.4.321/src/main/runtime/rpc/methods/orchestration/worker/start/launch/worker-launch-preferences.ts#L29-L71) は要求値のコピーやセッション初期値を使う。|`effective` が一致しても推論時の実モデルの証明にはならない。|

したがって Plugin 単体による全経路の固定は採用しない。新規端末の拒否だけに価値がある場合も、まず架空環境で通過・拒否・障害時の挙動を一経路ずつ確認する。対象外アプリに影響する共通フックは追加しない。

## Copilot で区別する経路

[Copilot CLI 1.0.129](https://github.com/github/copilot-cli/releases/tag/v1.0.129) の Linux 配布物を通常のホーム・認証・通信から隔離した。以下は同梱ヘルプと Orca 1.4.321 の実装の比較で、Windows の実行結果ではない。

- `copilot help environment` と `copilot help config` によれば `COPILOT_MODEL` と設定の `model` は `--model` や `/model` で変更できる。`continueOnAutoMode` が `true` だと対象の利用制限時に Auto で再試行する。既定は `false` だが、これだけでは別の経路を制限しない。
- `copilot help agents` は個人用 Agent の `model` に複数候補を許し、`model-policy` も列挙する。フィールドが存在するだけで全 Worker の強制設定とは判断しない。Orca の `--agent copilot` は実行する CLI の選択で、Copilot 自身の `--agent` はカスタム Agent の選択。
- Orca の[端末用カタログ](https://github.com/stablyai/orca/blob/v1.4.321/src/shared/agent-session/options/catalog-providers/agent-session-option-catalog-copilot.ts#L27-L63) は `--model` と `--reasoning-effort` を扱う。一方 [ACP 用のユーザー追加引数処理](https://github.com/stablyai/orca/blob/v1.4.321/src/main/copilot/copilot-acp-user-launch-args.ts#L47-L70) はこの二つを除く。後者は Worker 起動オプション自体を無視するという意味ではない。
- [補助テキスト生成](https://github.com/stablyai/orca/blob/v1.4.321/src/main/text-generation/agent-generation-request.ts#L192-L197) には、指定モデルが利用不可という特定の応答で[モデルと推論強度を外して再試行](https://github.com/stablyai/orca/blob/v1.4.321/src/main/text-generation/failures/copilot-unavailable-model-retry.ts#L18-L53)する経路がある。会話名・コミット文なども固定対象なら、確認できるまで生成を使わない。これを通常の `worker-start` の挙動と混同しない。

## 次の候補：個人用カスタム Agent のモデル制約

[GitHub のコマンド仕様](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) では、個人用 `~/.copilot/agents/` の定義にモデルを一つだけ記し、必須ポリシーを設定すると、定義外のモデルへの置換を拒否できる。これはその定義を選択した場合の仕様。Orca の Worker と Copilot 内のサブエージェントは別物。自動選択・候補リスト・親からの継承を固定手段にしない。

- 同じ公式資料でも `--model` の説明は `model-policy: required`、定義表は `modelPolicy` と記載。Linux 版 1.0.129 の `copilot help agents` は前者。隔離した `copilot config` で `subagents.agents.owc-probe.modelPolicy` の設定と取得はともに未知のキーとして拒否された。これは設定コマンドの結果であり、Agent ファイル内の可否とは別。両表記を併記したり推測で適用したりしない。
- Orca の [ACP 引数の許可リスト](https://github.com/stablyai/orca/blob/v1.4.321/src/main/copilot/copilot-acp-user-launch-args.ts#L6-L16) は `--agent` を含む。[新規端末の比較](../validation-results.md) では、Orca の `--agent copilot` だけで Copilot 側に `--agent` は付かなかった。製品単位でその引数が届くか、親や他の製品に影響しないか、新規と再開の双方で定義が選択されるかは未実証。共通設定は変更しない。
- [Enterprise の model](https://docs.github.com/en/copilot/reference/enterprise-administrators/enterprise-managed-settings#model) は新規会話の既定値。[リポジトリのモデル許可リスト](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference) は代替モデルを要求し、業務ツリーに管理ファイルを置くため不採用。同資料の `continueOnAutoMode` は利用制限時の再試行だけを制御する。

採用条件は、個人領域だけで対象 Worker が該当定義を必ず選び、利用不可・競合・定義欠落時に対象外の推論を開始しないこと。設定画面のロック表示だけでは合格にしない。確証が得られるまで設定ファイルは配布せず、固定必須の運用では起動しない。

### 製品別の引数はどこから来るか

1.4.321 の [起動設定の型](https://github.com/stablyai/orca/blob/v1.4.321/src/shared/agent-launch/choices/tui-agent-launch-defaults.ts#L32-L43) は `GlobalSettings` の一部。[引数の解決](https://github.com/stablyai/orca/blob/v1.4.321/src/shared/agent-launch/choices/agent-launch-profile.ts#L40-L63) は呼び出し側の `userArgs` がなければ `agentDefaultArgs[agent]` を参照する。ここに製品 ID や Workspace ID はない。`projectAgentLaunchProfile` という関数名を製品別設定の根拠にしない。

同版の `worker-start --help` と `agent launch --help` では、実行する Agent とは別に Copilot のカスタム Agent 名や任意の追加引数を渡す専用オプションを確認できなかった。内部の `userArgs` が存在することと CLI で選択できることは別。共通 Arguments の書き換えは他の案件にも影響し得るため採用しない。固定必須の製品は、専用の経路で選択を保証できるまで停止する。

## 再検討条件

隔離試験で不足した機能と失敗経路を記録してから、対象を絞った診断・照合を検討する。補助を自作する場合の第一候補は TypeScript。配布はビルド済み JS、追加ランタイム・実行時外部依存を原則不要とし、Windows 側の Node 対応版を確認する。診断や更新のために Worker を自動起動しない。
