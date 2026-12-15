# セットアップ手順（ユーザー作業）

外部サービスへの登録・認証・課金に関わる作業はユーザーが行う。
**秘密情報（シークレット、トークン、APIキー）をチャットに貼らないこと。**
各サービスの管理画面と、後述の安全な登録経路（Cloudflare Secrets /
Museのセキュア入力カード）でのみ扱う。

画面の名称や手順は各サービスの最新公式ドキュメントで確認すること
（本書は2026-12-15時点の想定手順で、未検証）。

## 1. LINE公式アカウントとMessaging APIチャネル

1. LINE公式アカウントを作成する（ビジネスID登録が必要。個人専用とし、
   検索・公開設定は必要最小限にする）
2. LINE Official Account Manager で、その公式アカウントの
   Messaging API利用を有効にする（プロバイダーを選択。これにより
   Messaging APIチャネルが作成される。2024-09-04以降、LINE Developers
   コンソールからチャネルを直接作成することはできない。
   公式: https://developers.line.biz/ja/docs/messaging-api/getting-started ）
3. チャネルの「Messaging API設定」で以下を確認・設定する
   - チャネルシークレット（手順5でCloudflare Secretsへ登録）
   - チャネルアクセストークン（長期）を発行（同上）
   - Webhook URLは手順5のデプロイ後に設定する
   - 応答メッセージ・あいさつメッセージなど自動応答はオフにする
     （Workerが返信するため。二重返信防止）
4. 自分のLINEユーザーIDの確認方法
   - LINE Developers コンソールのチャネル基本設定に表示される
     「あなたのユーザーID」を使うのが確実
   - または、Webhookを一度受けてWorkerのログ等で確認する方法もあるが、
     本実装は未許可ユーザーを保存しないため、コンソール表示を推奨

## 2. CloudflareアカウントとD1

1. Cloudflareアカウントを作成する（無料プラン想定。無料枠の条件は要確認）
2. Wranglerを導入する（Node.js必須）

```bash
npm install -g wrangler
wrangler login
```

3. D1データベースを作成し、出力された `database_id` を
   `worker/wrangler.toml` のプレースホルダへ置換する

```bash
cd worker
wrangler d1 create muse-line-bridge
wrangler d1 migrations apply muse-line-bridge --remote
```

## 3. LINE専用Gemini APIキー（①）の発行

Phase 3（`ROUTING_MODE=gemini`）で必要。Phase 2の間は不要。

1. Google AI Studio / Google Cloud で、既存のMuse用キー（②）とは
   別のプロジェクトを作成し、APIキーを新規発行する（利用量・課金・
   レート制限を独立管理するため）
2. データ利用条件と無料枠・料金を公式情報で確認する
3. キーは手順5でCloudflare Secretsへ登録する。チャットには貼らない

## 4. Muse↔Workers間シークレットの生成

十分に長いランダム文字列を生成する（例: `openssl rand -hex 32`）。
同じ値をCloudflare Secrets（手順5）とClaude側カスタムコネクタ（手順6）の
両方に登録する。生成した値をチャットに貼らないこと。

## 5. WorkerのデプロイとSecrets登録

```bash
cd worker
wrangler secret put LINE_CHANNEL_SECRET
wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
wrangler secret put ALLOWED_LINE_USER_ID
wrangler secret put MUSE_API_SECRET
wrangler secret put GEMINI_API_KEY        # Phase 3以降
wrangler deploy
```

- `wrangler.toml` の `ROUTING_MODE` はPhase 2の間 `muse_only` のまま
- デプロイ後に表示されるWorker URLを控える

## 6. LINE側Webhook設定

LINE Developers コンソールのMessaging API設定で、Webhook URLに
`https://<Worker URL>/webhook/line` を設定し、Webhookの利用をオンにする。
「検証」ボタンで疎通確認する。

## 7. Muse側の設定

### カスタムコネクタ登録（認証付きAPI用）

Museに「line-bridge用のカスタムコネクタを登録して」と依頼すると、
セキュア入力カードが提示される。そこで手順4のシークレットを入力する。

- プロバイダ名: `line-bridge`（想定）
- APIホスト: デプロイしたWorkerのホスト名
- 認証方式: APIキー（Bearerヘッダ）
- 登録後、`muse/scripts/muse_api.py` の `PROVIDER` / `WORKER_HOST` を
  実値にし、サロゲート付与部分を有効化する（Museが実施）

### Hook登録

詳細は [muse/README.md](muse/README.md) を参照。
スクリプトを `~/hooks/scripts/` へ配置し、dry-run確認後に有効化する。

## 8. 動作確認（Phase 2）

1. LINEから公式アカウントへメッセージを送る
2. Hookがwakeし、Museがclaim→回答→LINEへ返信されることを確認
3. 未許可アカウントから送って無視されることを確認
4. `GET /health` と `GET /api/muse/pending` の応答を確認

受入テスト項目は [STATUS.md](STATUS.md) のPhase別進捗と合わせて実施する。
