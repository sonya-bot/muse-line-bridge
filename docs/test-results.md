# テスト結果

## 単体テスト（ローカル）

- 実行日時: 2026-12-15 12:58 JST
- 実行環境: Node.js v24.22.1、`cd worker && npm test`
  （`node --test "tests/*.test.js"`、npm install 不要）
- D1はインメモリのフェイク、LINE / Gemini への fetch はモック
- 結果: **25件中25件合格（fail 0）**

| テスト | 結果 |
|---|---|
| 署名検証: 正しい署名は通り、誤った署名は拒否される | 合格 |
| Webhook: 署名NGは401で保存されない | 合格 |
| Webhook: 未許可ユーザーは無視され保存されない | 合格 |
| Webhook: ALLOWED_LINE_USER_ID未設定時は503で何も処理しない | 合格 |
| Webhook: 重複受信（同じwebhookEventId）は二重登録されない | 合格 |
| muse_only: 全件PENDINGとして登録される | 合格 |
| geminiモード: direct判定で即返信し、Muse依頼は作られない | 合格 |
| geminiモード: muse判定でPENDING登録される | 合格 |
| geminiモード: Gemini障害時はmuseへフォールバックする | 合格 |
| geminiモード: 不正なスキーマ出力はmuseへフォールバックする | 合格 |
| geminiモード: 明示的なMuse希望はGeminiを呼ばず転送する | 合格 |
| pending: 無認証で真偽値と件数のみ返し、本文・IDを含まない | 合格 |
| claim: 認証なし・誤った認証は401 | 合格 |
| claim: 排他制御され、二重claimでは同じ依頼が渡らない | 合格 |
| claim: ロック期限切れのPROCESSINGは再取得でき、試行上限でFAILEDになる | 合格 |
| result: 認証なしは401 | 合格 |
| result: Reply Token有効期限内はReply APIで送信しCOMPLETEDになる | 合格 |
| result: Reply Token期限切れはPush APIで送信する | 合格 |
| result: 完了済みへの再送は重複送信されない | 合格 |
| result: 長文は分割して送信される | 合格 |
| splitMessage: 改行優先で分割される | 合格 |
| context: 認証付きで直近履歴が時系列順に返る | 合格 |
| progress: 記録のみでLINE送信しない | 合格 |
| notify: 許可ユーザーへPush送信する | 合格 |
| health: okを返す | 合格 |

## Hookスクリプトのモック確認

- 実行日時: 2026-12-15 12:57 JST
- `curl` をモックし、実際のHookランタイム（`hatch_hook_runtime.sh`）で実行
- 未処理あり: `wake`（ペイロードは件数のみ）を確認
- 直後の再実行: クールダウンにより `silent` になることを確認
- `bash -n` 構文確認、`muse_api.py` の `py_compile` と `--help` も確認済み

## 未実施（デプロイ後に実施）

指示書の受入テスト（LINE実機での送受信、未許可ユーザー拒否、
Reply Token期限切れ、定期通知、ローカルMac停止時の継続など）は
外部サービス登録・デプロイ後に実施する。項目は STATUS.md 参照。
