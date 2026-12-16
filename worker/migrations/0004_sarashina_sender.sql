-- Sarashina の直接回答を履歴へ保存できるよう sender_type の制約を拡張する。
-- SQLite / D1 では CHECK 制約を直接変更できないため、FK で結ばれた
-- messages と requests を新しい定義で作り直してデータを移す。
CREATE TABLE messages_new (
  id               TEXT PRIMARY KEY,
  webhook_event_id TEXT UNIQUE,
  line_message_id  TEXT UNIQUE,
  session_id       TEXT,
  line_user_id     TEXT,
  direction        TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender_type      TEXT NOT NULL CHECK (sender_type IN ('user', 'gemini', 'sarashina', 'muse', 'system')),
  message_type     TEXT NOT NULL DEFAULT 'text',
  body             TEXT,
  route            TEXT,
  request_id       TEXT,
  created_at       INTEGER NOT NULL
);

INSERT INTO messages_new (
  id, webhook_event_id, line_message_id, session_id, line_user_id,
  direction, sender_type, message_type, body, route, request_id, created_at
)
SELECT
  id, webhook_event_id, line_message_id, session_id, line_user_id,
  direction, sender_type, message_type, body, route, request_id, created_at
FROM messages;

CREATE TABLE requests_new (
  id                      TEXT PRIMARY KEY,
  message_id              TEXT NOT NULL REFERENCES messages_new (id),
  line_user_id            TEXT NOT NULL,
  session_id              TEXT,
  body                    TEXT NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'PENDING'
                          CHECK (status IN ('PENDING', 'PROCESSING', 'RESULT_READY',
                                            'COMPLETED', 'FAILED', 'CANCELLED')),
  reply_token             TEXT,
  reply_token_expires_at  INTEGER,
  result_text             TEXT,
  progress                TEXT,
  attempts                INTEGER NOT NULL DEFAULT 0,
  claimed_at              INTEGER,
  locked_until            INTEGER,
  error                   TEXT,
  created_at              INTEGER NOT NULL,
  updated_at              INTEGER NOT NULL,
  slow_notice_sent_at     INTEGER
);

INSERT INTO requests_new (
  id, message_id, line_user_id, session_id, body, status,
  reply_token, reply_token_expires_at, result_text, progress, attempts,
  claimed_at, locked_until, error, created_at, updated_at, slow_notice_sent_at
)
SELECT
  id, message_id, line_user_id, session_id, body, status,
  reply_token, reply_token_expires_at, result_text, progress, attempts,
  claimed_at, locked_until, error, created_at, updated_at, slow_notice_sent_at
FROM requests;

DROP TABLE requests;
DROP TABLE messages;
ALTER TABLE messages_new RENAME TO messages;
ALTER TABLE requests_new RENAME TO requests;

CREATE INDEX idx_messages_session_created
  ON messages (session_id, created_at);
CREATE INDEX idx_messages_created
  ON messages (created_at);
CREATE INDEX idx_requests_status_created
  ON requests (status, created_at);
