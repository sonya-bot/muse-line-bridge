-- 実行時設定（ダッシュボードから変更可能）。例: gemini_model
CREATE TABLE IF NOT EXISTS config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
