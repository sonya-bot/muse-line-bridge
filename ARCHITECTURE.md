# アーキテクチャ

## 目的

新しいAIエージェントを一から構築するのではなく、現在のMuseが有する
人格（SOUL.md）、長期記憶（MEMORY.md等）、ファイル、外部サービス連携、
タスク管理機能を維持したまま、LINE上から会話・タスク実行できるようにする。

## 構成図

```mermaid
flowchart TD
    U[ユーザー] <-->|会話| L[LINE公式アカウント]
    L <-->|Messaging API| W[Cloudflare Workers]
    W <-->|推論リクエスト| G1[振り分けLLM（追加・切り替え可）]
    G1 --> R{Museへの処理依頼が必要か}
    R -->|不要| A[振り分けLLMによる直接回答]
    A --> W
    R -->|必要| Q[処理依頼の登録]
    Q --> D[(Cloudflare D1)]
    W <--> D
    D <-->|Workers経由| H[Muse Hook]
    H <--> M[Muse メインエージェント]
    M <--> S[SOUL.md]
    M <--> MEM[MEMORY.md]
    M <--> G2[既存の補助LLM]
    M <--> T[外部サービス・ツール]
    M <--> F[ファイル・実行環境]
    M <--> J[タスク管理]
    M -->|処理結果| W
    W -->|回答・通知| L
```

## 各コンポーネントの責任範囲

### LINE公式アカウント

- ユーザーからのメッセージ受信、AIからの回答表示
- Museからの自発的な通知
- 将来的な画像・音声・ファイルの送受信

### Cloudflare Workers（`worker/src/index.js`）

- LINE Webhook受信・署名検証（HMAC-SHA256 / base64 / タイミングセーフ比較）
- LINEユーザーIDによるアクセス制御（許可ID未設定時は503で安全側に倒す）
- 振り分けLLMアダプタの呼び出しと応答スキーマ検証
- 会話履歴の管理、Museへの処理依頼の登録・取得API提供
- Museからの処理結果受信、LINEへの回答送信（Reply優先、期限切れはPush）
- 重複処理防止、状態管理、長文分割
- Workers自体はAIとしての意思決定を行わない

### 振り分けLLM（追加・切り替え可）

- 一次対応とルーティング: `{route:"direct",reply}` か `{route:"muse",reason}`
- 判断失敗・曖昧な場合はMuseへフォールバック
- 明示的なMuse希望も含め、単語一致ではなくLLMが文脈で振り分けを判断する
- 渡すのは新しいメッセージと直近10件のLINE会話のみ。長期記憶全体は渡さないが、
  直近会話に個人情報が含まれる場合があるため、利用条件の確認が必要
- 組み込みはGemini / Sarashina。任意のOpenAI互換APIは設定だけで追加でき、
  独自APIはアダプタ追加で対応する（[docs/llm-providers.md](docs/llm-providers.md)）
- 有効なプロバイダ・モデル等はD1 `config` で切り替わり、再デプロイ不要
- プロンプト正本は `prompts/line-router.md`

### Muse（既存メインエージェント）

- Hookのwakeで起動したワーカーが、認証付きAPIで処理依頼をclaimし、
  独立して処理方法を判断して最終回答をresult APIへ返却する
- SOUL.md / MEMORY.md / 既存ツール / 補助LLMの利用はClaude自身が判断
- 最終回答は振り分けLLMで再生成しない（機械的な分割整形のみWorkerが行う）

### 起動方式（Hookポーリング）

1. Hookスクリプトが10秒程度の間隔で `GET /api/muse/pending` を確認する
2. 未処理がなければ `silent` で終了し、エージェントは起動しない
3. 未処理があれば `wake` し、ワーカーエージェントがclaim以降を担当する
4. 連続wake抑制のため、状態ファイルで前回wake時刻を管理し
   クールダウン（既定120秒）中はsilentにする

Hookスクリプトには秘密情報を渡せないため、pendingは無認証で
真偽値と件数のみを返す（[SECURITY.md](SECURITY.md) 参照）。

## ルーティングモード

| モード | 動作 |
|---|---|
| `muse_only` | 全メッセージをMuseへ転送（動作確認用） |
| `gemini` | 振り分けLLMが判定し、directは即返信（通常運用） |

`worker/wrangler.toml` の `ROUTING_MODE` で切り替える。

## 処理状態

```text
PENDING -> PROCESSING -> RESULT_READY -> COMPLETED
              |  ^            |
              |  |            +-> FAILED（LINE送信失敗）
              +--+ ロック期限切れで再claim（試行上限3回、超過でFAILED）
CANCELLED（取消用に予約）
```

- claimは条件付きUPDATEで排他を担保し、created_at順に取得する
- resultはPROCESSING→RESULT_READY遷移に成功した呼び出しだけが送信する
  （二重送信防止）。送信成功後にCOMPLETED更新が失敗した場合は
  RESULT_READYのまま残り、自動再送はしない（手動確認で復旧）
- Webhook再送は `webhook_event_id` / `line_message_id` のユニーク制約で排除

## 会話履歴と記憶

- LINE会話履歴の正本はD1（`messages` テーブル）
- 長期記憶の正本は既存のMEMORY.md等。LINE側へ全体を複製しない
- LINE会話が自動で全て長期記憶に入る構成にはせず、既存の記憶管理方針を維持
- Web版とLINE間の共有は、Museが長期記憶へ書いた分だけ

## 状況ダッシュボード（Muse Space）

稼働状態・振り分け履歴・LLM設定・LINE送信を Muse の Space で扱える。
Space自体はリポジトリに含まれず、Museに依頼して環境に合わせて作る。
詳細は [docs/dashboard.md](docs/dashboard.md) を参照。
