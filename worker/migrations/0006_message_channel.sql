-- 担当チャンネル分離（片方向）:
-- 振り分けLLMには自チャンネルの会話だけを渡し、Museには全チャンネルを渡す。
ALTER TABLE messages ADD COLUMN channel TEXT;

-- 既存の送信メッセージは送信者から担当を決める。
UPDATE messages
SET channel = CASE
  WHEN sender_type IN ('muse', 'system') THEN 'muse'
  ELSE sender_type
END
WHERE direction = 'outbound';

-- 既存の受信メッセージは、直後に送られた回答の担当へ紐づける。
UPDATE messages
SET channel = COALESCE((
  SELECT o.channel
  FROM messages o
  WHERE o.session_id = messages.session_id
    AND o.direction = 'outbound'
    AND o.created_at >= messages.created_at
  ORDER BY o.created_at ASC
  LIMIT 1
), 'muse')
WHERE direction = 'inbound';

CREATE INDEX IF NOT EXISTS idx_messages_session_channel_created
  ON messages (session_id, channel, created_at);
