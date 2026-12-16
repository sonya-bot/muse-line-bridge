# Museで状況ダッシュボード（Space）を作る

LINE連携が動いたら、稼働状態・振り分け・LLM設定を Muse の Space
（ダッシュボード）で見られるようにできる。ダッシュボード自体のコードは
このリポジトリには含まれない。Muse に依頼して、その人の環境
（Worker URL・D1・コネクタ）に合わせて作ってもらうのが前提。

## 作り方

ブリッジのセットアップ（[SETUP.md](../SETUP.md)）が終わって LINE で
送受信できる状態で、Muse に次のように依頼する。

> LINE Botの状況ダッシュボードをSpaceで作って。
> Workerは `https://<your-worker>.workers.dev`、D1は `muse-line-bridge`。
> 稼働状態と処理待ち件数、直近の質問と振り分け（LLM直接回答 / Muse転送、
> 理由、返信、返信時間）、振り分けLLMのプロファイル追加・切り替え（組み込みのGemini / Sarashinaと、
> 任意のOpenAI互換API。表示名・モデル・base URL・APIキーSecret名・推論の長さ）と
> 固定文でのテスト送信、LINEへの即時送信と予約送信を入れて。
> 秘密情報はSpaceに書かず、既存のコネクタ経由で読んで。

Muse が Space を作成し、データ取得・更新・送信は Space のアクションと
バックグラウンドタスク経由で行う。作ったあとは実画面で、表示が実データと
一致するか（件数・直近のやり取り・設定値）を確認すること。

## 画面に入れるもの（実例）

- 稼働状態・処理待ち件数: Worker の `GET /health` と
  `GET /api/muse/pending`（無認証・件数のみ）を直接問い合わせて定期更新
- 質問と振り分け: D1 の `messages` / `requests` から直近のやり取りを
  古い順（最新が下、LINEのトーク画面と同じ並び）で表示。質問・振り分け先・
  理由・返信・返信時間を出す。日次/累計の件数と振り分け内訳も
- LLM設定: 振り分けLLMのプロファイルを複数保持して切り替えられるようにする。
  組み込みはGemini / Sarashina。任意のOpenAI互換APIは、表示名（label）・
  モデル・base URL・APIキーSecret名・JSONモード・reasoning_effort送信有無を
  入力して追加できる。APIキー自体は入力・保存せず、Cloudflare Worker Secretへ
  登録済みのSecret名だけを保持する。推論の長さ
  （minimal / low / medium / high）も選べる。
  プロファイル一覧は秘密でない設定として保存し、有効化時は D1 の `config`
  テーブルへ `llm_provider` / `llm_model` / `llm_base_url` / `llm_label` /
  `llm_api_key_secret` / `llm_json_mode` / `llm_send_reasoning_effort` /
  `llm_thinking_level` を書き込む。Worker が次のメッセージから読む。
  詳細は [llm-providers.md](llm-providers.md)
- LLMテスト: 固定文「こんにちは」を `POST /api/muse/llm-test`（旧名 `gemini-test` も可） に送り、
  振り分け結果・返信・理由・所要時間・エラーを表示する。
  LINEには送信されない。自由記述にしないのは、テスト経由で任意の
  プロンプトを送れる口にしないため
- LINEへ送信: `POST /api/muse/notify` 経由の即時送信（2段階確認）と
  日時指定の予約送信・予約取り消し。Push送信はLINEの無料送信通数を
  消費する点に注意

## データの取り方

- 軽い状態（稼働・処理待ち）は Worker へ直接問い合わせる
- 履歴・統計・config は D1 をコネクタ経由で読む。Space から D1 を
  直接読めない場合は、バックグラウンドタスクが読み取ってスナップショットを
  保存し、Space はそれを表示する。更新タスクは毎回一意にして二重起動を
  防ぎ、古いスナップショットは「いつ時点か」を画面に出す
- 設定変更（モデル切り替え等）も同様に、書き込みタスクの完了を確認して
  から画面の表示を確定させる。書き込み前に「切り替わった」と表示しない

## 注意

- Worker のシークレットや API キーを Space のコード・データに書かない。
  認証付きAPIは Muse のカスタムコネクタ経由で呼ぶ
- ダッシュボードに表示される会話本文は個人情報。Space を公開共有しない
- 「更新できている」かは、実データを変えて（LINEから1通送る等）画面に
  反映されるかで確認する。取得失敗時は古い表示のままにせず、
  エラーと最終更新時刻を出す
