-- Muse転送後、返信に時間がかかっている場合の通知済み時刻
ALTER TABLE requests ADD COLUMN slow_notice_sent_at INTEGER;
