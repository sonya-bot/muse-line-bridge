# 振り分けLLMの追加・切り替え

振り分けLLMは固定ではない。組み込みプリセットを使うことも、任意の
OpenAI互換APIを追加することも、独自API用のアダプタを実装することもできる。
同時に有効になるのは1つで、切り替えは再デプロイなしで反映される。

## 組み込みプリセット

| provider | API | APIキーのSecret名 | 備考 |
|---|---|---|---|
| `gemini` | Gemini API | `GEMINI_API_KEY` | 既定 |
| `sarashina` | Sarashina（OpenAI互換） | `SARASHINA_API_KEY` | 日本国外IPを弾く場合があるためWorker placementを東京寄りにする |

モデルはD1 `config` の `llm_model`、推論の長さは
`llm_thinking_level`（旧 `gemini_thinking_level` も可）で切り替える。

## 任意のOpenAI互換APIを追加する（コード変更不要）

Chat Completions形式（`POST .../chat/completions`、Bearer認証、
`choices[0].message.content`）に対応するAPIなら、設定だけで追加できる。

1. APIキーをCloudflare Worker Secretとして登録する。
   名前は任意（例: `MY_LLM_API_KEY`）。キー自体をD1やダッシュボードに書かない。
2. D1 `config` に次を設定する。ダッシュボードのLLM設定からでもよい。

| key | 値の例 | 説明 |
|---|---|---|
| `llm_provider` | `openai_compatible` | 汎用アダプタを使う |
| `llm_base_url` | `https://api.example.com/v1` | `/chat/completions` まで書いてもよい。HTTPS必須 |
| `llm_model` | `your-model` | モデルID |
| `llm_label` | `my-llm` | 返信末尾タグと履歴の送信者名。英小文字・数字・`-`・`_` |
| `llm_api_key_secret` | `MY_LLM_API_KEY` | 手順1のSecret名。省略時は `ROUTER_LLM_API_KEY` |
| `llm_json_mode` | `0` / `1` | `response_format: json_object` を送るか。既定は送らない |
| `llm_send_reasoning_effort` | `0` / `1` | `reasoning_effort` を送るか。既定は送らない |
| `llm_thinking_level` | `low` | 推論の長さ。`reasoning_effort` 有効時に使う |

3. `POST /api/muse/llm-test`（旧名 `gemini-test` も可）やダッシュボードの
   テスト送信で、振り分け結果と応答時間を確認する。

互換APIが `response_format` や `reasoning_effort` を400で拒否した場合は、
その任意フィールドを外して1回だけ自動再試行する。503/429は1秒待って
1回再試行し、それでも失敗したら10分間そのプロバイダをスキップして
Museへ直行する。タイムアウトは20秒で、通知してMuseへ回す。

複数の候補を保持して切り替えたい場合は、プロバイダごとにSecretを分けて
登録し、ダッシュボード側にプロファイル（表示名・provider・モデル・
base URL・Secret名など、秘密でない設定）として保存する。切り替え時は
有効プロファイルの値を上記configキーへ書き込む。Workerは有効な1件だけを読む。

## 独自API用アダプタを追加する

OpenAI互換でないAPIは、`worker/src/index.js` にアダプタを追加する。

1. `routeWith<Provider>(env, { text, context, timeoutMs, cfg })` を実装する。
   システム指示は `ROUTER_SYSTEM_INSTRUCTION`、ユーザープロンプトは
   `routerPrompt(text, context)` を使う。
2. 応答テキストを `parseRouterDecision(raw, label)` に渡して
   `{ route: "direct", reply, provider }` または
   `{ route: "muse", reason, provider }` を返す。
   障害時は `routerFallback(label, reason)` を返し、例外を投げない。
3. `routeWithLLM` の分岐にprovider名を追加する。
4. APIキーはWorker Secretにし、モデル等の既定値は `wrangler.toml` の
   `[vars]`、実行時切替はD1 `config` に置く。
5. `worker/tests/worker.test.js` にdirect判定と障害時フォールバックの
   テストを追加する。

未知のprovider名が設定された場合は、別のLLMへ黙って倒さず
`llm_unknown_provider` としてClaudeへフォールバックする。

## プライバシーと利用条件

振り分けLLMには、新しいメッセージと、そのLLM自身の担当チャンネルの
直近10件だけが送られる（片方向分離）。Museの回答・通知、Muse宛て
だった発言、他のLLMの回答は渡らない。直前の担当名だけは本文なしの
メタデータとして渡る。逆にMuseには全チャンネルの履歴が渡る。
ユーザーの発言自体に個人情報が
含まれる場合もあるため、追加するAPIのデータ利用条件、
学習利用の有無、保存期間、レート制限、料金を事前に確認すること。
無料枠やベータ提供は条件が変わる場合がある。
