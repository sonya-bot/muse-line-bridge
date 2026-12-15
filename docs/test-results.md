# テスト

## 単体テスト

```bash
cd worker
npm test
```

`node --test` で25件。D1はフェイク、LINE/Geminiへのfetchはモックで、
外部サービスへの接続は不要（npm installも不要）。

カバー範囲：

- Webhook署名検証（正常・不正）、未許可ユーザーの拒否、重複イベントの排除
- `muse_only` モードでの全件キュー投入
- Geminiルーティング：direct / muse / 障害時・不正スキーマ時のフォールバック、
  明示的なMuse希望の検出
- pendingレスポンスに本文が含まれないこと
- claimの排他制御、ロック期限切れの再取得、試行上限でのFAILED遷移
- 認証なしclaim/resultの拒否
- Reply/Pushの切り替え、重複送信防止、長文分割
- context / progress / notify / health

## Hookスクリプト

モックcurlで、処理待ちあり→wake、クールダウン中→silentを確認済み。

## 実機確認の目安

デプロイ後は、少なくとも次を確認するとよい。

- LINEから挨拶・一般質問 → Geminiが直接回答する
- 個人の予定の質問 → Museへ転送され、カレンダーを参照して返信する
- 未許可アカウントからのメッセージが無視される
- Reply Token期限切れ時にPushへ切り替わる
- Gemini障害時にMuseへフォールバックする
