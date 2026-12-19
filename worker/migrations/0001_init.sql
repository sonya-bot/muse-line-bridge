-- muse-line-bridge 初期スキーマ
-- 適用: wrangler d1 migrations apply <DB名> --remote（SETUP.md 参照）
-- 時刻はすべて Unix epoch ミリ秒（INTEGER）で保存する。

-- LINE上の会話履歴（受信・送信の両方）
CREATE TABLE IF NOT EXISTS messages (
  id               TEXT PRIMARY KEY,
  webhook_event_id TEXT UNIQUE,          -- LINE Webhook の再送による重複排除用
  line_message_id  TEXT UNIQUE,          -- LINE メッセージIDによる重複排除用
  session_id       TEXT,                 -- 個人専用のため LINEユーザーID を使う
  line_user_id     TEXT,
  direction        TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender_type      TEXT NOT NULL, -- user / muse / system / 振り分けLLMのラベル
  message_type     TEXT NOT NULL DEFAULT 'text',
  body             TEXT,
  route            TEXT,                 -- direct / muse / notify など
  channel          TEXT,                 -- 担当: muse / 振り分けLLMのラベル
  request_id       TEXT,                 -- 対応する requests.id（あれば）
  created_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_session_created
  ON messages (session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_created
  ON messages (created_at);
CREATE INDEX IF NOT EXISTS idx_messages_session_channel_created
  ON messages (session_id, channel, created_at);

-- Muse への処理依頼
CREATE TABLE IF NOT EXISTS requests (
  id                      TEXT PRIMARY KEY,
  message_id              TEXT NOT NULL REFERENCES messages (id),
  line_user_id            TEXT NOT NULL,
  session_id              TEXT,
  body                    TEXT NOT NULL,  -- ユーザーの原文
  status                  TEXT NOT NULL DEFAULT 'PENDING'
                          CHECK (status IN ('PENDING', 'PROCESSING', 'RESULT_READY',
                                            'COMPLETED', 'FAILED', 'CANCELLED')),
  reply_token             TEXT,           -- 期限切れ後は Push API を使う
  reply_token_expires_at  INTEGER,
  result_text             TEXT,           -- Muse の最終回答
  progress                TEXT,           -- 進捗メモ（LINEには送らない）
  attempts                INTEGER NOT NULL DEFAULT 0,
  claimed_at              INTEGER,
  locked_until            INTEGER,        -- この時刻を過ぎたら再 claim 可能
  error                   TEXT,           -- エラー分類のみ（本文・トークンは入れない）
  created_at              INTEGER NOT NULL,
  updated_at              INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_requests_status_created
  ON requests (status, created_at);
