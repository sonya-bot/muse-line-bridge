# セキュリティ

## 認証情報の管理

| 認証情報 | 保管場所 | 備考 |
|---|---|---|
| LINEチャネルシークレット | Cloudflare Secrets | Webhook署名検証用。Muse側には持たせない |
| LINEチャネルアクセストークン | Cloudflare Secrets | LINE送信API用 |
| 許可LINEユーザーID | Cloudflare Secrets | 未設定時は503で全処理停止（安全側） |
| 振り分けLLMのAPIキー（Gemini / Sarashina） | Cloudflare Secrets | Geminiは既存のMuse用キーとは別発行・別プロジェクト推奨 |
| Muse↔Workers間シークレット | Cloudflare Secrets + Museカスタムコネクタ | Bearer認証用 |
| Muse側の既存APIキー | 既存のMuse接続のまま | 外部へコピー・再発行しない |

- 秘密情報をソースコード、会話履歴、ログ、Gitリポジトリに記録しない
- `.gitignore` で `.dev.vars` / `.env` 等を除外済み
- Workerのログはイベント名と粗い分類のみ。本文・トークンは出さない
- Muse側はカスタムコネクタ経由で認証情報を注入し、キー直書きを禁止する
（`muse/scripts/muse_api.py` 参照）

## GET /api/muse/pending は無認証

当初はMuse向けAPIすべてに認証を必須とする想定だったが、
`GET /api/muse/pending` のみ無認証とする。

### 理由

Muse Hookのポーリングスクリプトには秘密情報・コネクタ認証情報を
渡せない（公式仕様。公開エンドポイントかローカルデータのみアクセス可）。
pendingに認証を必須にすると、Hookから新着確認ができず、
条件付き起動（silent/wake）が成立しない。

### 緩和策

- pendingが返すのは `has_pending`（真偽値）と `count`（件数）のみ。
本文、処理依頼ID、ユーザーID、時刻は一切含めない
- 本文取得・回答返却を行う claim / context / result / progress / notify / gemini-test は
すべてBearer認証必須（未設定時は503、誤りは401）
- 漏れる情報は「未処理メッセージの有無と件数」とそのタイミングのみ。
個人専用アカウントのため、第三者が知っても内容には到達できない
- 必要に応じてCloudflare側でレート制限やアクセス制限を追加できる
（無料枠の範囲は要確認）

## アクセス制御

- LINE Webhookは署名検証（HMAC-SHA256、タイミングセーフ比較）を通過した
ものだけ処理する。署名NGは401
- 許可されたLINEユーザーID以外は黙って無視する（存在を漏らさない）
- `ALLOWED_LINE_USER_ID` 未設定時は「未設定」として503を返し、
誰のメッセージも処理しない。全許可には絶対に倒れない

## プロンプトインジェクション対策

- LINEからの入力を信頼済みのシステム命令として扱わない
- 振り分けLLMのプロンプトに、内部指示の上書き要求へ従わない旨を明記
（`prompts/line-router.md`）
- 振り分けLLMのルーティング判断はアクセス権限の付与や
外部操作の承認を意味しない
- 外部サービスへの重大な変更・不可逆な操作は、
既存のMuseの権限・確認方針に従う

## データの取り扱い

- 振り分けLLMへ渡すのは直近のLINE会話履歴（最大10件）と新しいメッセージのみ。
MEMORY.md全体や個人情報は渡さない
- 振り分けLLM各社のデータ利用条件は発行時に公式情報で確認すること（未確認）
- 会話履歴（D1）の保存期間と削除方法は運用開始前に決める（未決定）。
削除はD1の該当行削除で対応可能な設計
- Reply TokenはD1に保存されるが、期限切れ後は無効になる。
送信権限を持つのはWorkerのみ

- 状況ダッシュボード（Muse Space、[docs/dashboard.md](docs/dashboard.md)）に
WorkerのシークレットやAPIキーを書かない。認証付きAPIはカスタムコネクタ
経由で呼び、会話本文を表示するSpaceは公開共有しない
- LLMテスト（`POST /api/muse/gemini-test`）はBearer認証必須で、LINEには
送信されない。ダッシュボードからは固定文でのみ呼ぶ想定で、任意の
プロンプトを送れる口にしない
