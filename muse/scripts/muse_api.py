#!/usr/bin/env python3
"""muse-line-bridge: ワーカーエージェント用 認証付きAPIヘルパー（スケルトン）

wake 後に起動したワーカーエージェントが、Worker の認証付きAPI
（claim / context / result / progress / notify / gemini-test）を呼ぶためのヘルパー。

認証情報の扱い（重要）:
- MUSE_API_SECRET をこのファイルや環境変数、コマンド引数に直書きしない。
- 前提は Muse のカスタムコネクタ経由の認証情報注入:
  custom_connector_setup スキルの dynamic_credentials.py が提供する
  add_surrogate_to_request() でサロゲートを付け、登録済みホストへの
  承認済みリクエスト時にだけ実シークレットへ差し替えられる。
- 登録手順は SETUP.md「Muse側カスタムコネクタ登録」を参照。
  登録後は PROVIDER を実値にし、WORKER_HOST を環境変数
  LINE_BRIDGE_WORKER_HOST か直接編集で実ホストにすること。

使い方（登録後）:
    python3 muse_api.py claim
    python3 muse_api.py context --limit 20
    python3 muse_api.py result --request-id <id> --text "回答"
    python3 muse_api.py progress --request-id <id> --text "調査中"
    python3 muse_api.py notify --text "リマインダー"
    python3 muse_api.py gemini-test --text "こんにちは"
"""

import argparse
import json
import os
import pathlib
import sys
import urllib.request

# カスタムコネクタ登録時に決めるプロバイダ名と Worker ホスト。
# ホストは環境変数 LINE_BRIDGE_WORKER_HOST で上書きできる。
PROVIDER = "custom.line-bridge"  # 例: provider="line-bridge" で登録した場合
WORKER_HOST = os.environ.get(
    "LINE_BRIDGE_WORKER_HOST", "muse-line-bridge.REPLACE_ME.workers.dev"
)
WORKER_BASE_URL = f"https://{WORKER_HOST}"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """認証付きリクエストでリダイレクトを追わない（認証情報の漏出防止）。"""

    def redirect_request(self, *args, **kwargs):
        raise RuntimeError("redirect refused, verify the endpoint")


def _request(method, path, payload=None):
    url = f"{WORKER_BASE_URL}{path}"
    data = json.dumps(payload).encode() if payload is not None else None
    request = urllib.request.Request(url, data=data, method=method)
    request.add_header("content-type", "application/json")
    # Cloudflare rejects the default Python-urllib User-Agent (error 1010).
    request.add_header("user-agent", "muse-line-bridge/1.0")

    # カスタムコネクタ経由で認証情報を注入する（実シークレットは
    # 登録済みホストへの承認済みリクエスト時にだけ差し替えられる）。
    sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
    from dynamic_credentials import add_surrogate_to_request, read_json_response

    add_surrogate_to_request(request, PROVIDER, allowed_hosts=[WORKER_HOST])
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as res:
        return read_json_response(res)


def main():
    parser = argparse.ArgumentParser(description="muse-line-bridge API helper")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("claim", help="処理待ち依頼を1件取得する")

    p_context = sub.add_parser("context", help="直近の会話履歴を取得する")
    p_context.add_argument("--limit", type=int, default=20)

    p_result = sub.add_parser("result", help="Museの回答を返却する")
    p_result.add_argument("--request-id", required=True)
    p_result.add_argument("--text")
    p_result.add_argument("--text-file", help="回答を書いたファイル（長文向け）")

    p_progress = sub.add_parser("progress", help="進捗を記録する（LINE送信なし）")
    p_progress.add_argument("--request-id", required=True)
    p_progress.add_argument("--text", required=True)

    p_notify = sub.add_parser("notify", help="LINEへ自発的に通知する")
    p_notify.add_argument("--text")
    p_notify.add_argument("--text-file")

    p_test = sub.add_parser("gemini-test", help="振り分けLLMをテストする（LINE送信なし）")
    p_test.add_argument("--text", default="こんにちは")

    args = parser.parse_args()

    def text_of():
        if getattr(args, "text_file", None):
            return pathlib.Path(args.text_file).read_text(encoding="utf-8")
        if args.text:
            return args.text
        parser.error("--text か --text-file が必要です")

    if args.command == "claim":
        result = _request("POST", "/api/muse/claim", {})
    elif args.command == "context":
        result = _request("GET", f"/api/muse/context?limit={args.limit}")
    elif args.command == "result":
        result = _request(
            "POST", "/api/muse/result",
            {"request_id": args.request_id, "text": text_of()},
        )
    elif args.command == "progress":
        result = _request(
            "POST", "/api/muse/progress",
            {"request_id": args.request_id, "progress": args.text},
        )
    elif args.command == "notify":
        result = _request("POST", "/api/muse/notify", {"text": text_of()})
    elif args.command == "gemini-test":
        result = _request("POST", "/api/muse/gemini-test", {"text": args.text})
    else:
        parser.error("unknown command")

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
