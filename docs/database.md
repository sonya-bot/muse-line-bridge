# データベース設計（Cloudflare D1）

マイグレーション: `worker/migrations/0001_init.sql` 〜 `0005_llm_sender_label.sql`
時刻はすべてUnix epochミリ秒（INTEGER）。

## messages（LINE会話履歴）

| カラム | 型 | 説明 |
|---|---|---|
| id | TEXT PK | 内部ID（UUID） |
| webhook_event_id | TEXT UNIQUE | Webhook再送の重複排除用 |
| line_message_id | TEXT UNIQUE | LINEメッセージIDの重複排除用 |
| session_id | TEXT | 個人専用のためLINEユーザーID |
| line_user_id | TEXT | 送受信相手 |
| direction | TEXT | inbound / outbound |
| sender_type | TEXT | user / muse / system / 振り分けLLMのラベル（gemini、sarashina、任意ラベル） |
| message_type | TEXT | 既定 text（将来 image/audio/file） |
| body | TEXT | 本文 |
| route | TEXT | direct / muse / notify |
| request_id | TEXT | 対応する requests.id |
| created_at | INTEGER | 送受信日時 |

インデックス: `(session_id, created_at)`, `(created_at)`

## requests（Museへの処理依頼）

| カラム | 型 | 説明 |
|---|---|---|
| id | TEXT PK | 処理依頼ID（UUID） |
| message_id | TEXT FK | 起点の messages.id |
| line_user_id | TEXT | 返信先 |
| session_id | TEXT | セッション |
| body | TEXT | ユーザーの原文 |
| status | TEXT | PENDING / PROCESSING / RESULT_READY / COMPLETED / FAILED / CANCELLED |
| reply_token | TEXT | Reply API用（期限切れ後はPush） |
| reply_token_expires_at | INTEGER | Reply Token有効期限 |
| result_text | TEXT | Museの最終回答 |
| progress | TEXT | 進捗メモ（LINE送信なし） |
| attempts | INTEGER | claim試行回数（上限3） |
| claimed_at | INTEGER | 最終claim時刻 |
| locked_until | INTEGER | ロック期限。過ぎたら再claim可 |
| error | TEXT | エラー分類のみ（本文・トークン禁止） |
| created_at / updated_at | INTEGER | 作成・更新日時 |
| slow_notice_sent_at | INTEGER | 「対応中」通知の送信日時 |

インデックス: `(status, created_at)`（claimの順序取得用）

## config（実行時設定）

| カラム | 型 | 説明 |
|---|---|---|
| key | TEXT PK | 設定キー |
| value | TEXT | 設定値 |

主なキー: `llm_provider`（gemini / sarashina / openai_compatible）、
`llm_model`、`llm_base_url`、`llm_label`、`llm_api_key_secret`、
`llm_json_mode`、`llm_send_reasoning_effort`、`llm_thinking_level`
（minimal / low / medium / high）、`gemini_model` /
`gemini_thinking_level`（旧キー）、
`<provider>_cooldown_until`（サーキットブレーカーの解除時刻）。
詳細は [llm-providers.md](llm-providers.md)。
Workerがメッセージごとに読むため、再デプロイなしで切り替わる。
ダッシュボード（[dashboard.md](dashboard.md)）から変更する想定。

## 備考

- 無料送信通数の残量管理は未実装。
  Push送信回数は messages の route と requests の状態から概算可能
- 保存期間・削除方法は運用開始前に決定する
