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

## 再試行の注意（v1.4.321）

[起動処理](https://github.com/stablyai/orca/blob/v1.4.321/src/cli/orchestration/workers/worker-launch-handler.ts#L44-L107) はモデルを任意指定として扱う。未指定時に Copilot がどの値を最終選択するかはこの処理だけでは分からない。[CLI 定義](https://github.com/stablyai/orca/blob/v1.4.321/src/cli/specs/orchestration-worker-specs.ts#L49-L61) では、再試行時にモデルと effort の両方を省略し再試行先が対応する場合に引き継ぐ。ただしリモート所有の Dispatch をこちらで再試行すると Agent のみ維持される。既存会話への追送は再試行と区別し、継承を仮定しない。

## どの経路なら拒否できるか（v1.4.321 のソース調査）

|対象|確認した範囲|判断|
|---|---|---|
|ターミナルの新規 Agent|[公式 Plugin ガイド](https://github.com/stablyai/orca/blob/v1.4.321/src/cli/skills/guides/orca-plugin-authoring/references/host-api.md#L159-L174) と [起動処理](https://github.com/stablyai/orca/blob/v1.4.321/src/main/ipc/pty/spawn/spawn-agent-launch-plugin-hook.ts#L28-L63) では `agent.launch.before` でコマンドを検査し拒否可能。復元・再開時はこの処理を通らない。|新規端末だけの補助候補。エラーや時間切れは既定で通過し得るため `onError: deny` の評価が必要。[フック呼出処理](https://github.com/stablyai/orca/blob/v1.4.321/src/main/plugins/hooks/plugin-hook-dispatch.ts#L48-L61) は対象ハンドラーがないと入力をそのまま返す。|
|端末への送信・ツール|同ガイドの `agent.prompt.before` は Orca が端末に送る要求用。手入力は対象外。`agent.tool.before` の判定を待つのはこの版では Claude Code。|Copilot のツール拒否や、全 Chat の送信前拒否には使えると仮定しない。Copilot CLI 自身の Hooks とは別の API。|
|構造化 Chat Worker|[配置](https://github.com/stablyai/orca/blob/v1.4.321/src/main/runtime/rpc/methods/orchestration/worker/start/placement/worker-placement-topology.ts#L135-L168) と [セッション作成](https://github.com/stablyai/orca/blob/v1.4.321/src/main/runtime/rpc/methods/orchestration/structured-workers/orchestration-structured-worker-session.ts#L133-L185) では明示モデルでモデル選択を置換。未指定ならホストの新規 Chat 用初期値を使う経路がある。[初期値処理](https://github.com/stablyai/orca/blob/v1.4.321/src/shared/native-chat/input/session-options/native-chat-session-option-defaults.ts#L72-L111) は Agent ごとの設定を参照する。|Bot の現在の会話モデルを継承する前提を置かない。Copilot が最終的に何を選ぶか、端末用フックがこの経路を覆うかは未確認。|
|起動記録|[起動設定の記録](https://github.com/stablyai/orca/blob/v1.4.321/src/main/runtime/rpc/methods/orchestration/worker/start/launch/worker-launch-preferences.ts#L29-L71) は要求値のコピーやセッション初期値を使う。|`effective` が一致しても推論時の実モデルの証明にはならない。|

したがって Plugin 単体による全経路の固定は採用しない。新規端末の拒否だけに価値がある場合も、まず架空環境で通過・拒否・障害時の挙動を一経路ずつ確認する。対象外アプリに影響する共通フックは追加しない。

## 再検討条件

隔離試験で不足した機能と失敗経路を記録してから、対象を絞った診断・照合を検討する。補助を自作する場合の第一候補は TypeScript。配布はビルド済み JS、追加ランタイム・実行時外部依存を原則不要とし、Windows 側の Node 対応版を確認する。診断や更新のために Worker を自動起動しない。
