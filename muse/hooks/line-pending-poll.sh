#!/usr/bin/env bash
# muse-line-bridge: LINE処理依頼の新着ポーリング用 Hook スクリプト（テンプレート）
#
# 配置先: ~/hooks/scripts/line-pending-poll.sh にコピーして使う。
# 登録方法は muse/README.md を参照。
#
# 重要:
# - Hook スクリプトには秘密情報を渡せないため、このスクリプトは
# 無認証の GET /api/muse/pending（真偽値と件数のみ）を叩くだけ。
# - 本文の取得・回答返却は wake 後に起動するワーカーエージェントが
# 認証付きAPI（カスタムコネクタ経由）で行う。
# - URL はデプロイ後に実際の Workers URL へ置き換えること。
# URL 自体は秘密情報ではない（pending は公開情報のみ返す設計）。
set -euo pipefail
source "$HATCH_HOOK_RUNTIME"

# デプロイした Worker の URL
WORKER_BASE_URL="https://muse-line-bridge.REPLACE_ME.workers.dev"

# 連続 wake 抑制: 前回 wake からこの秒数以内は、未処理が残っていても
# silent にする（ワーカー処理中に毎ポーリングで起動し続けるのを防ぐ）。
# ワーカーが claim すれば pending 件数は減るため、通常は自然に収まる。
WAKE_COOLDOWN_SECS=120

response="$(
curl --fail --silent --show-error --max-time 10 \
"${WORKER_BASE_URL}/api/muse/pending" 2>/dev/null
)" || {
# 取得失敗（ネットワーク障害・Worker停止など）は判断材料がないので silent。
# 次回ポーリングで再試行される。
log "pending_fetch_failed" '{}'
silent "pending fetch failed" '{}'
}

has_pending="$(printf '%s' "$response" | jq -r '.has_pending // false')"
count="$(printf '%s' "$response" | jq -r '.count // 0')"

if [ "$has_pending" != "true" ]; then
silent "no pending requests" "{\"count\": ${count}}"
fi

# 前回 wake 時刻を状態ファイルで管理し、クールダウン中は silent。
state="$(hook_state_get)"
last_wake_at="$(printf '%s' "$state" | jq -r '.last_wake_at // 0')"
now="$(date +%s)"

if (( now - last_wake_at < WAKE_COOLDOWN_SECS )); then
silent "pending exists but in wake cooldown" "{\"count\": ${count}}"
fi

hook_state_set "{\"last_wake_at\": ${now}}"
log "pending_detected" "{\"count\": ${count}}"
wake "LINEからの処理依頼が待機中" "{\"count\": ${count}}"
