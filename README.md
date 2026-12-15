# muse-line-bridge

自分専用のLINE公式アカウントから、既存のMuse（人格・長期記憶・ファイル・
外部サービス連携・タスク管理を維持したまま）と会話・タスク実行するための
中継システム。

LINE専用のGemini API（①）が一次対応とルーティングを担当し、個人の記憶や
外部サービス、高度なタスクが必要な場合のみMuseへ処理を委任する。
Muse内部の意思決定・ツール選択・既存Gemini API（②）の利用可否には
外部から介入しない。

## 構成

```text
ユーザー <-> LINE公式アカウント <-> Cloudflare Workers <-> Gemini API ①（LINE専用）
                                        |
                                   Cloudflare D1（会話履歴・処理依頼）
                                        |
                              Muse Hook（ポーリング）
                                        |
                              Muse メインエージェント
                              （SOUL.md / MEMORY.md / 既存ツール / Gemini API ②）
```

詳細は [ARCHITECTURE.md](ARCHITECTURE.md) を参照。

## 現在の状態

ローカル実装と単体テストまで完了。外部サービスへの登録・デプロイは未実施。
進捗と未確認事項は [STATUS.md](STATUS.md)、
ユーザー側の作業手順は [SETUP.md](SETUP.md) を参照。

## ディレクトリ

```text
muse-line-bridge/
├── README.md / ARCHITECTURE.md / SECURITY.md / SETUP.md / STATUS.md
├── worker/          Cloudflare Worker（依存なしの素のJavaScript）
│   ├── src/index.js
│   ├── tests/       node --test 用テスト（D1フェイク・fetchモック）
│   ├── migrations/  D1マイグレーションSQL
│   └── wrangler.toml
├── muse/            Muse側（Hookスクリプト・APIヘルパー）
├── prompts/         Geminiルーティング用プロンプト
└── docs/            API仕様・DB設計・テスト結果
```

## テスト

```bash
cd worker
npm test        # node --test "tests/*.test.js"（npm install 不要）
```

## 重要な設計判断

`GET /api/muse/pending` は無認証で、真偽値と件数のみを返す。
Muse Hookのポーリングスクリプトには秘密情報を渡せないためで、
本文・IDは一切含めない。理由と緩和策は [SECURITY.md](SECURITY.md) を参照。
