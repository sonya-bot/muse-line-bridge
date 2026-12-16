# muse-line-bridge

Talk to your [Muse](https://muse.ai) agent from LINE.

自分専用のLINE公式アカウントから、既存のMuse（人格・長期記憶・ファイル・
外部サービス連携・タスク管理を維持したまま）と会話・タスク実行するための
中継システム。ローカルPCを常時起動しておく必要はない。

一次対応と振り分けは、ユーザーが選んだLLMが担当する。日常会話や一般的な
質問はそのLLMが直接答え、個人の予定・記憶、外部サービス操作、最新情報の
調査、ファイルやコードの実行など、Museが必要な依頼だけをClaudeへ回す。

## 振り分けLLMは追加・切り替えできる

特定のLLMに固定されていない。

- **組み込みプリセット**: Gemini、Sarashina
- **任意のOpenAI互換API**: base URL・モデル・表示名・APIキーSecret名を
  設定するだけで追加できる（コード変更不要）
- **独自API**: Workerにアダプタを追加すれば対応できる

複数の候補をプロファイルとして保持し、ダッシュボードやD1設定から
再デプロイなしで切り替えられる。APIキー自体はCloudflare Worker Secretに
置き、ダッシュボードにはSecret名だけを保持する。
詳細は [docs/llm-providers.md](docs/llm-providers.md)。

> 振り分けLLMには、新しいメッセージと直近10件のLINE会話が送られる。
> 個人の予定などが含まれる場合もあるため、使うLLMのデータ利用条件・
> 学習利用・保存期間・料金を事前に確認すること。

## できること

- LINEからClaudeへ、予定確認・メールやNotion等の確認・調査・タスク依頼
- 一般質問や雑談は振り分けLLMが即答し、Museの起動を待たない
- 振り分けは単語一致ではなく、LLMが会話の文脈で判断する
  （「Museに聞いて」のような明示希望も含む）
- 返信末尾に送信者タグ `(gemini)` / `(sarashina)` / `(任意ラベル)` /
  `(muse)` が付き、誰が答えたか分かる
- Museの返信が遅い場合は「対応中」通知を1回送る
- Reply Tokenが期限切れ・消費済みならPush APIへ自動フォールバック
- 振り分けLLMがタイムアウト・503・429の場合はClaudeへ回し、
  10分間そのLLMをスキップするサーキットブレーカー付き
- 状況ダッシュボード（Muse Space）で稼働状態・振り分け履歴・
  LLMプロファイルの追加と切り替え・LINE送信を扱える

## 仕組み

```text
あなた <-> LINE公式アカウント <-> Cloudflare Workers <-> 振り分けLLM
                                       |
                                  Cloudflare D1（履歴・依頼キュー・設定）
                                       |
                             Muse Hook（ポーリング）
                                       |
                             Muse（記憶・ツール・外部サービス）
```

- **Cloudflare Workers** がLINE Webhookを受け、署名検証と
  本人のLINEユーザーIDだけを通すアクセス制御を行い、振り分けて返信する。
- **振り分けLLM** は `{route:"direct", reply}` か
  `{route:"muse", reason}` を返す。失敗・不正な出力はすべてClaudeへ回す。
  振り分け方針の正本は [prompts/line-router.md](prompts/line-router.md)。
  直近会話に予定などが書かれていても、現在状態の質問は転記せず
  Museへ委任する。
- **Muse** はHookで依頼を受け取り、通常の記憶・ツール・連携を使って
  処理し、結果をWorker経由でLINEへ返す。
- 毎分Cronが、送信直前で止まった返信の復旧と「対応中」通知を行う。

## 必要なもの

- Museアカウント
- LINE公式アカウント（Messaging APIを有効化できるもの）
- Cloudflareアカウント（Workers / D1）
- 振り分けLLMのAPIキー（Gemini / Sarashina / 任意のOpenAI互換API。
  全件Claudeへ回す `muse_only` 運用なら不要）

個人利用では各サービスの無料枠で運用できる場合が多いが、無料枠・料金・
レート制限・LINEのPush送信通数はプランや時期で変わる。課金設定のある
プロジェクトを使う場合は料金が発生し得るため、公式情報で確認すること。

## セットアップ

### Museに任せる場合（推奨）

自分のMuseに、このリポジトリのURLと一緒にこう依頼する。

> このリポジトリ（muse-line-bridge）を使って、私専用のLINE公式アカウント
> からあなたと会話できるように構築して。アカウント作成・認証・課金に
> 関わる操作は事前に確認して。秘密情報はチャットに貼らせず、セキュアな
> 登録経路を使って。振り分けLLMは後から追加・切り替えできる形にして。

### 手動で進める場合

[SETUP.md](SETUP.md) に手順がある。要点は次のとおり。

1. LINE公式アカウントを作り、Messaging APIを有効化する
2. CloudflareにD1を作り、マイグレーションを適用してWorkerをデプロイする
3. 各シークレットをWorker Secretとして登録する
   （LINEの2件、許可ユーザーID、Muse間シークレット、LLMのAPIキー）
4. LINEのWebhook URLを `https://<your-worker>/webhook/line` に設定する
5. Muse側にカスタムコネクタとHookを登録する
6. 任意で状況ダッシュボードSpaceを作る（[docs/dashboard.md](docs/dashboard.md)）

## ダッシュボード（Muse Space）

ブリッジが動いたら、Museに状況ダッシュボードSpaceの作成を依頼できる。
稼働状態と処理待ち件数、質問ごとの振り分け先・理由・返信・返信時間、
LLMプロファイルの追加・切り替えと固定文テスト、LINEへの即時・予約送信を
扱える。ダッシュボード自体のコードはこのリポジトリに含まれず、
各自の環境に合わせてClaudeが作る。作り方は
[docs/dashboard.md](docs/dashboard.md)。

## リポジトリ構成

```text
muse-line-bridge/
├── README.md / SETUP.md / ARCHITECTURE.md / SECURITY.md
├── worker/          Cloudflare Worker（依存なしの素のJavaScript）
│   ├── src/index.js
│   ├── tests/       node --test スイート
│   ├── migrations/  D1スキーマ
│   └── wrangler.toml
├── muse/            Muse側（Hookスクリプト・APIヘルパー）
├── prompts/         振り分けLLMのシステムプロンプト
└── docs/            API仕様・DB設計・LLM追加手順・ダッシュボード・テスト結果
```

## テスト

```bash
cd worker
npm test   # node --test、npm install不要
```

## セキュリティ

- 許可するLINEユーザーIDは1つだけ。他の人は黙って無視される。
- LINEからの入力はユーザーの発言として扱い、システム指示にはしない。
- `GET /api/muse/pending` は意図的に無認証で、真偽値と件数だけを返す
  （Hookスクリプトに秘密情報を渡せないため）。本文やIDは含めず、
  他のAPIはすべてBearer認証必須。詳細は [SECURITY.md](SECURITY.md)。
- シークレットとAPIキーはCloudflare Worker SecretとClaudeのセキュアな
  認証情報ストアに置き、このリポジトリには入れない。

## 制限

- 現在はテキストメッセージのみ。画像・音声・ファイルは今後の課題。
- LINE会話履歴はD1に保存される。Web版Claudeと共有されるのは、
  Museが長期記憶へ書いた分だけ。
- Push送信はLINEプランの月間送信通数を消費する。
- 振り分けLLMの応答品質・速度・可用性は、選んだプロバイダとモデルに依存する。

## ライセンス

MIT
