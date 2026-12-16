# API仕様

ベースURLはデプロイしたWorkerのURL。時刻はUnix epochミリ秒。

## POST /webhook/line

LINE Webhook受信。`x-line-signature` ヘッダの署名検証必須。

- 署名NG: `401 {error:"invalid_signature"}`
- `ALLOWED_LINE_USER_ID` 未設定: `503 {error:"allowed_user_not_configured"}`
- 正常: `200 {ok:true, accepted:<処理した件数>}`
- 未許可ユーザー・テキスト以外・重複イベントは黙って無視（200）

## GET /api/muse/pending

**無認証**（理由は [../SECURITY.md](../SECURITY.md)）。
真偽値と件数のみ返し、本文・IDは含めない。

```json
{ "has_pending": true, "count": 2 }
```

件数には、PENDINGに加えてロック期限切れで再claim可能なPROCESSING
（試行上限未満）を含む。

## 以下はすべて Bearer認証必須

`Authorization: Bearer <MUSE_API_SECRET>`。
未設定時は503、誤りは401。

## POST /api/muse/claim

処理待ちをcreated_at順に1件取得し、PROCESSING化する（排他制御あり）。

```json
{
  "request": {
    "id": "...",
    "body": "ユーザーの原文",
    "session_id": "...",
    "attempts": 1,
    "locked_until": 1700000600000,
    "created_at": 1700000000000,
    "context": [
      { "direction": "inbound", "sender_type": "user",
        "body": "...", "created_at": 1700000000000 }
    ]
  }
}
```

処理待ちがなければ `{ "request": null }`。
競合で取得できなかった場合は `{ "request": null, "conflict": true }`。

## GET /api/muse/context?limit=20&session_id=...

直近の会話履歴を時系列順に返す。limitは1〜100（既定20）。

## POST /api/muse/result

Museの最終回答を返却し、LINEへ送信する。

リクエスト: `{ "request_id": "...", "text": "回答" }`

- Reply Tokenが有効期限内ならReply API、切れていればPush API
- 長文は5,000文字（要確認）ごとに分割。1回の送信は最大5メッセージ
- 完了済みへの再送は `{ok:true, already_completed:true}` で重複送信しない
- PROCESSING以外への送信は `409`
- LINE送信失敗は `502` で、状態はFAILEDになる

成功時: `{ "ok": true, "via": "reply" | "push", "chunks": <分割数> }`

## POST /api/muse/progress

進捗を記録するのみで、LINEへは送信しない（既定）。

リクエスト: `{ "request_id": "...", "progress": "調査中" }`

## POST /api/muse/notify

許可ユーザーへPush送信する（Museからの自発的通知用）。

リクエスト: `{ "text": "リマインダー" }`

## POST /api/muse/llm-test（旧名 gemini-test）

振り分けLLMのテスト。LINEには送信されない。ダッシュボードの
「LLMテスト」から固定文で呼ぶ想定（[dashboard.md](dashboard.md)）。

リクエスト: `{ "text": "こんにちは" }`

成功時:
`{ "ok": true, "provider": "<有効LLMのラベル>", "route": "direct" | "muse", "reply": "...", "reason": "...", "latency_ms": 1234 }`

LLM障害時は `ok: false` で `error` に分類（例: `gemini_timeout`,
`sarashina_http_503`, `openai_compatible_not_configured`,
`llm_unknown_provider`）が入る。
テストは60秒で打ち切り、サーキットブレーカー中でも実行される
（回復確認のため）。

## GET /health

`{ "ok": true }`

## 備考

- 返信末尾には送信者タグ `(gemini)` / `(sarashina)` / `(任意LLMラベル)` / `(muse)` が
  Worker側で自動付与される（既に付いていれば重複しない）
- Muse転送から60秒経っても返信がなければ「対応中」通知を1回だけ送る
  （毎分Cron確認のため実際は60〜120秒）
