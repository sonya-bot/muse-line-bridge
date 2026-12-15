#!/usr/bin/env python3
"""muse-line-bridge: ワーカーエージェント用 認証付きAPIヘルパー（スケルトン）

wake 後に起動したワーカーエージェントが、Worker の認証付きAPI
（claim / context / result / progress / notify）を呼ぶためのヘルパー。

認証情報の扱い（重要）:
- MUSE_API_SECRET をこのファイルや環境変数、コマンド引数に直書きしない。
- 前提は Muse のカスタムコネクタ経由の認証情報注入:
  custom_connector_setup スキルの dynamic_credentials.py が提供する
  add_surrogate_to_request() でサロゲートを付け、登録済みホストへの
  承認済みリクエスト時にだけ実シークレットへ差し替えられる。
- 現時点ではカスタムコネクタ未登録のため、このファイルはスケルトン。
  登録手順は SETUP.md「Muse側カスタムコネクタ登録」を参照。
  登録後は PROVIDER / WORKER_HOST を実値にし、_request() の
  サロゲート付与を有効化すること。

使い方（登録後）:
    python3 muse_api.py claim
    python3 muse_api.py context --limit 20
    python3 muse_api.py result --request-id <id> --text "回答"
    python3 muse_api.py progress --request-id <id> --text "調査中"
    python3 muse_api.py notify --text "リマインダー"
"""

import argparse
import json
import sys
import urllib.request

# 【要置換】カスタムコネクタ登録時に決めるプロバイダ名と Worker ホスト
PROVIDER = "custom.line-bridge"  # 例: provider="line-bridge" で登録した場合
WORKER_HOST = "muse-line-bridge.REPLACE_ME.workers.dev"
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

    # --- カスタムコネクタ登録後に有効化する ---
    # sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
    # from dynamic_credentials import add_surrogate_to_request, read_json_response
    # add_surrogate_to_request(request, PROVIDER, allowed_hosts=[WORKER_HOST])
    # with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as res:
    #     return read_json_response(res)
    # -----------------------------------------

    raise SystemExit(
        "未接続: カスタムコネクタ登録後に _request() のサロゲート付与を"
        "有効化してください。手順は SETUP.md を参照。"
    )


def main():
    parser = argparse.ArgumentParser(description="muse-line-bridge API helper")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("claim", help="処理待ち依頼を1件取得する")

    p_context = sub.add_parser("context", help="直近の会話履歴を取得する")
    p_context.add_argument("--limit", type=int, default=20)

    p_result = sub.add_parser("result", help="Museの回答を返却する")
    p_result.add_argument("--request-id", required=True)
    p_result.add_argument("--text", required=True)

    p_progress = sub.add_parser("progress", help="進捗を記録する（LINE送信なし）")
    p_progress.add_argument("--request-id", required=True)
    p_progress.add_argument("--text", required=True)

    p_notify = sub.add_parser("notify", help="LINEへ自発的に通知する")
    p_notify.add_argument("--text", required=True)

    args = parser.parse_args()

    if args.command == "claim":
        result = _request("POST", "/api/muse/claim", {})
    elif args.command == "context":
        result = _request("GET", f"/api/muse/context?limit={args.limit}")
    elif args.command == "result":
        result = _request(
            "POST", "/api/muse/result",
            {"request_id": args.request_id, "text": args.text},
        )
    elif args.command == "progress":
        result = _request(
            "POST", "/api/muse/progress",
            {"request_id": args.request_id, "progress": args.text},
        )
    elif args.command == "notify":
        result = _request("POST", "/api/muse/notify", {"text": args.text})
    else:
        parser.error("unknown command")

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
