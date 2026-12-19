# データベース設計（Cloudflare D1）

マイグレーション: `worker/migrations/0001_init.sql` 〜 `0006_message_channel.sql`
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
| channel | TEXT | 担当チャンネル: muse / 振り分けLLMのラベル。片方向分離に使う |
| request_id | TEXT | 対応する requests.id |
| created_at | INTEGER | 送受信日時 |

インデックス: `(session_id, created_at)`, `(created_at)`, `(session_id, channel, created_at)`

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

インデックス: `(status, created_at)`（claimの順序取得用）

## 備考

- 無料送信通数の残量管理は未実装（STATUS.mdの残課題）。
  Push送信回数は messages の route と requests の状態から概算可能
- 保存期間・削除方法は運用開始前に決定する
