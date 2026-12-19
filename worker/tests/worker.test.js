// muse-line-bridge Worker テスト
// 実行: node --test tests/   （worker/ ディレクトリで）
// D1 はインメモリのフェイク、外部 fetch（LINE / Gemini）はモック。
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { handleRequest, verifyLineSignature, splitMessage } from "../src/index.js";

// ---------------------------------------------------------------------------
// D1 フェイク: src/index.js が発行する SQL の意味だけを再現する
// ---------------------------------------------------------------------------
class FakeD1 {
  constructor() {
    this.messages = [];
    this.requests = [];
  }
  prepare(sql) {
    const db = this;
    const normalized = sql
      .replace(/\s+/g, " ")
      .replace(/>=\?/g, ">= ?")
      .replace(/=\?/g, "= ?")
      .replace(/<\?/g, "< ?")
      .trim();
    return {
      _args: [],
      bind(...args) {
        this._args = args;
        return this;
      },
      async run() {
        return db._run(normalized, this._args);
      },
      async first() {
        const { results } = db._select(normalized, this._args);
        // 実D1と同様、行はコピーで返す（参照共有しない）
        return results[0] ? { ...results[0] } : null;
      },
      async all() {
        const { results } = db._select(normalized, this._args);
        return { results: results.map((r) => ({ ...r })) };
      },
    };
  }
  _insert(table, sql, args) {
    const cols = sql
      .match(/\(([^)]+)\) VALUES/)[1]
      .split(",")
      .map((c) => c.trim());
    const row = {};
    let argIdx = 0;
    // VALUES 内のリテラル（'PENDING' や 0）も順に処理する
    const valuesPart = sql.match(/VALUES \((.+)\)$/)[1];
    const tokens = valuesPart.split(",").map((t) => t.trim());
    cols.forEach((col, i) => {
      const tok = tokens[i];
      if (tok === "?") row[col] = args[argIdx++];
      else if (tok.startsWith("'")) row[col] = tok.slice(1, -1);
      else row[col] = Number(tok);
    });
    for (const col of ["webhook_event_id", "line_message_id"]) {
      if (row[col] != null && table.some((r) => r[col] === row[col])) {
        throw new Error(`UNIQUE constraint failed: ${col}`);
      }
    }
    table.push(row);
    return { meta: { changes: 1 } };
  }
  _run(sql, args) {
    if (sql.startsWith("UPDATE messages SET channel")) {
      const row = this.messages.find((m) => m.id === args[1]);
      if (row) row.channel = args[0];
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (sql.startsWith("INSERT INTO messages")) return this._insert(this.messages, sql, args);
    if (sql.startsWith("INSERT INTO requests")) return this._insert(this.requests, sql, args);
    if (sql.includes("SET status = 'FAILED', error = 'max_attempts_exceeded'")) {
      const [updatedAt, now, maxAttempts] = args;
      let changes = 0;
      for (const r of this.requests) {
        if (r.status === "PROCESSING" && r.locked_until < now && r.attempts >= maxAttempts) {
          r.status = "FAILED";
          r.error = "max_attempts_exceeded";
          r.updated_at = updatedAt;
          changes++;
        }
      }
      return { meta: { changes } };
    }
    if (sql.includes("SET status = 'PROCESSING'")) {
      const [lockedUntil, claimedAt, updatedAt, id, now] = args;
      const r = this.requests.find((x) => x.id === id);
      if (
        r &&
        (r.status === "PENDING" ||
          (r.status === "PROCESSING" && r.locked_until < now))
      ) {
        r.status = "PROCESSING";
        r.attempts += 1;
        r.locked_until = lockedUntil;
        r.claimed_at = claimedAt;
        r.updated_at = updatedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes("SET status = 'RESULT_READY'")) {
      const [resultText, updatedAt, id] = args;
      const r = this.requests.find((x) => x.id === id);
      if (r && r.status === "PROCESSING") {
        r.status = "RESULT_READY";
        r.result_text = resultText;
        r.updated_at = updatedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes("SET status = 'COMPLETED'")) {
      const [updatedAt, id] = args;
      const r = this.requests.find((x) => x.id === id);
      if (r && r.status === "RESULT_READY") {
        r.status = "COMPLETED";
        r.updated_at = updatedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes("SET status = 'FAILED', error = ?")) {
      const [error, updatedAt, id] = args;
      const r = this.requests.find((x) => x.id === id);
      if (r && r.status === "RESULT_READY") {
        r.status = "FAILED";
        r.error = error;
        r.updated_at = updatedAt;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes("SET progress = ?")) {
      const [progress, updatedAt, id] = args;
      const r = this.requests.find((x) => x.id === id);
      if (!r) return { meta: { changes: 0 } };
      r.progress = progress;
      r.updated_at = updatedAt;
      return { meta: { changes: 1 } };
    }
    throw new Error(`FakeD1: unsupported SQL: ${sql}`);
  }
  _select(sql, args) {
    if (sql.startsWith("SELECT COUNT(*)")) {
      const [now, maxAttempts] = args;
      const c = this.requests.filter(
        (r) =>
          r.status === "PENDING" ||
          (r.status === "PROCESSING" && r.locked_until < now && r.attempts < maxAttempts),
      ).length;
      return { results: [{ c }] };
    }
    if (sql.startsWith("SELECT * FROM requests WHERE (status")) {
      const [now, maxAttempts] = args;
      const rows = this.requests
        .filter(
          (r) =>
            (r.status === "PENDING" ||
              (r.status === "PROCESSING" && r.locked_until < now)) &&
            r.attempts < maxAttempts,
        )
        .sort((a, b) => a.created_at - b.created_at);
      return { results: rows.slice(0, 1) };
    }
    if (sql.startsWith("SELECT * FROM requests WHERE id")) {
      return { results: this.requests.filter((r) => r.id === args[0]) };
    }
    if (sql.includes("FROM messages")) {
      let rows = [...this.messages];
      let argIdx = 0;
      if (sql.includes("session_id = ?")) {
        const sessionId = args[argIdx++];
        rows = rows.filter((m) => m.session_id === sessionId);
      }
      if (sql.includes("channel = ?")) {
        const channel = args[argIdx++];
        rows = rows.filter((m) => m.channel === channel);
      }
      if (sql.includes("direction = 'outbound'")) {
        rows = rows.filter((m) => m.direction === "outbound" && m.channel != null);
      }
      const limit = sql.includes("LIMIT 1") ? 1 : args[argIdx];
      rows.sort((a, b) => b.created_at - a.created_at);
      return { results: rows.slice(0, limit) };
    }
    throw new Error(`FakeD1: unsupported SELECT: ${sql}`);
  }
}

// ---------------------------------------------------------------------------
// テスト用ヘルパー
// ---------------------------------------------------------------------------
const NOW = 1_700_000_000_000;
let env;
let fetchCalls;
let geminiResponder;
let sarashinaResponder;
let openAIResponder;
let lineResponder;
const realFetch = globalThis.fetch;

function makeEnv(overrides = {}) {
  return {
    DB: new FakeD1(),
    LINE_CHANNEL_SECRET: "test-channel-secret",
    LINE_CHANNEL_ACCESS_TOKEN: "test-access-token",
    ALLOWED_LINE_USER_ID: "Uallowed",
    MUSE_API_SECRET: "test-muse-secret",
    ROUTING_MODE: "muse_only",
    ...overrides,
  };
}

beforeEach(() => {
  env = makeEnv();
  fetchCalls = [];
  geminiResponder = null;
  sarashinaResponder = null;
  openAIResponder = null;
  lineResponder = null;
  globalThis.fetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), init });
    if (String(url).includes("generativelanguage.googleapis.com")) {
      if (geminiResponder) return geminiResponder();
      return new Response("{}", { status: 500 });
    }
    if (String(url).includes("api.sarashina.ai")) {
      if (sarashinaResponder) return sarashinaResponder();
      return new Response("{}", { status: 500 });
    }
    if (String(url).includes("llm.example.com")) {
      if (openAIResponder) return openAIResponder(String(url), init);
      return new Response("{}", { status: 500 });
    }
    if (String(url).includes("api.line.me") && lineResponder) {
      return lineResponder(String(url), init);
    }
    return new Response("{}", { status: 200 });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function sign(body, secret = env.LINE_CHANNEL_SECRET) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
  );
  return btoa(String.fromCharCode(...mac));
}

function lineEvent(overrides = {}) {
  return {
    type: "message",
    webhookEventId: "evt-1",
    replyToken: "reply-token-1",
    source: { type: "user", userId: "Uallowed" },
    message: { id: "msg-1", type: "text", text: "こんにちは" },
    ...overrides,
  };
}

async function postWebhook(events, { secret, signature } = {}) {
  const body = JSON.stringify({ destination: "Ubot", events });
  const req = new Request("https://worker.example/webhook/line", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-line-signature": signature ?? (await sign(body, secret)),
    },
    body,
  });
  return handleRequest(req, env, NOW);
}

function museRequest(path, { method = "POST", body, auth = "test-muse-secret" } = {}) {
  const headers = { "content-type": "application/json" };
  if (auth !== null) headers.authorization = `Bearer ${auth}`;
  return new Request(`https://worker.example${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function sarashinaJson(obj) {
  return () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
}

function geminiJson(obj) {
  return () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
}

// ---------------------------------------------------------------------------
// 署名検証
// ---------------------------------------------------------------------------
test("署名検証: 正しい署名は通り、誤った署名は拒否される", async () => {
  const body = JSON.stringify({ events: [] });
  assert.equal(await verifyLineSignature(body, await sign(body), env.LINE_CHANNEL_SECRET), true);
  assert.equal(await verifyLineSignature(body, await sign(body, "wrong"), env.LINE_CHANNEL_SECRET), false);
  assert.equal(await verifyLineSignature(body, "!!!not-base64!!!", env.LINE_CHANNEL_SECRET), false);
  assert.equal(await verifyLineSignature(body, null, env.LINE_CHANNEL_SECRET), false);
});

test("Webhook: 署名NGは401で保存されない", async () => {
  const res = await postWebhook([lineEvent()], { secret: "wrong-secret" });
  assert.equal(res.status, 401);
  assert.equal(env.DB.messages.length, 0);
  assert.equal(env.DB.requests.length, 0);
});

// ---------------------------------------------------------------------------
// ユーザー制限・重複排除
// ---------------------------------------------------------------------------
test("Webhook: 未許可ユーザーは無視され保存されない", async () => {
  const res = await postWebhook([
    lineEvent({ source: { type: "user", userId: "Ustranger" } }),
  ]);
  assert.equal(res.status, 200);
  assert.equal(env.DB.messages.length, 0);
  assert.equal(env.DB.requests.length, 0);
});

test("Webhook: ALLOWED_LINE_USER_ID未設定時は503で何も処理しない", async () => {
  env = makeEnv({ ALLOWED_LINE_USER_ID: undefined });
  const res = await postWebhook([lineEvent()]);
  assert.equal(res.status, 503);
  assert.equal(env.DB.messages.length, 0);
});

test("Webhook: 重複受信（同じwebhookEventId）は二重登録されない", async () => {
  await postWebhook([lineEvent()]);
  await postWebhook([lineEvent()]);
  assert.equal(env.DB.messages.length, 1);
  assert.equal(env.DB.requests.length, 1);
});

test("muse_only: 全件PENDINGとして登録される", async () => {
  await postWebhook([lineEvent()]);
  await postWebhook([
    lineEvent({
      webhookEventId: "evt-2",
      message: { id: "msg-2", type: "text", text: "明日の予定は？" },
    }),
  ]);
  assert.equal(env.DB.requests.length, 2);
  assert.ok(env.DB.requests.every((r) => r.status === "PENDING"));
  // muse_only では Gemini も LINE 送信も呼ばれない
  assert.equal(fetchCalls.length, 0);
});

// ---------------------------------------------------------------------------
// Gemini ルーティング
// ---------------------------------------------------------------------------
test("geminiモード: direct判定で即返信し、Muse依頼は作られない", async () => {
  env = makeEnv({ ROUTING_MODE: "gemini", GEMINI_API_KEY: "test-gemini-key" });
  geminiResponder = geminiJson({ route: "direct", reply: "やあ！" });
  const res = await postWebhook([lineEvent()]);
  assert.equal(res.status, 200);
  assert.equal(env.DB.requests.length, 0);
  const reply = fetchCalls.find((c) => c.url.endsWith("/message/reply"));
  assert.ok(reply);
  assert.equal(JSON.parse(reply.init.body).messages[0].text, "やあ！\n\n(gemini)");
  assert.equal(env.DB.messages.filter((m) => m.sender_type === "gemini").length, 1);
});

test("sarashinaモード: direct判定で即返信し、履歴にもsarashinaとして残る", async () => {
  env = makeEnv({
    ROUTING_MODE: "gemini",
    LLM_PROVIDER: "sarashina",
    SARASHINA_API_KEY: "test-sarashina-key",
  });
  sarashinaResponder = sarashinaJson({ route: "direct", reply: "やあ！" });
  const res = await postWebhook([lineEvent()]);
  assert.equal(res.status, 200);
  assert.equal(env.DB.requests.length, 0);
  const reply = fetchCalls.find((c) => c.url.endsWith("/message/reply"));
  assert.ok(reply);
  assert.equal(JSON.parse(reply.init.body).messages[0].text, "やあ！\n\n(sarashina)");
  assert.equal(env.DB.messages.filter((m) => m.sender_type === "sarashina").length, 1);
});

test("openai_compatible: 任意の互換APIを設定だけで追加できる", async () => {
  env = makeEnv({
    ROUTING_MODE: "gemini",
    LLM_PROVIDER: "openai_compatible",
    LLM_BASE_URL: "https://llm.example.com/v1",
    LLM_MODEL: "custom-model",
    LLM_LABEL: "my-llm",
    LLM_API_KEY_SECRET: "MY_LLM_API_KEY",
    MY_LLM_API_KEY: "test-router-key",
  });
  openAIResponder = () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ route: "direct", reply: "やあ！" }) } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  const res = await postWebhook([lineEvent()]);
  assert.equal(res.status, 200);
  assert.equal(env.DB.requests.length, 0);
  const call = fetchCalls.find((c) => c.url === "https://llm.example.com/v1/chat/completions");
  assert.ok(call);
  assert.equal(JSON.parse(call.init.body).model, "custom-model");
  assert.equal(env.DB.messages.filter((m) => m.sender_type === "my-llm").length, 1);
  const reply = fetchCalls.find((c) => c.url.endsWith("/message/reply"));
  assert.equal(JSON.parse(reply.init.body).messages[0].text, "やあ！\n\n(my-llm)");
});

test("openai_compatible: 任意フィールドを400で拒否されたら外して再試行する", async () => {
  env = makeEnv({
    ROUTING_MODE: "gemini",
    LLM_PROVIDER: "openai_compatible",
    LLM_BASE_URL: "https://llm.example.com/v1/chat/completions",
    LLM_MODEL: "custom-model",
    LLM_JSON_MODE: "1",
    LLM_SEND_REASONING_EFFORT: "1",
    ROUTER_LLM_API_KEY: "test-router-key",
  });
  let calls = 0;
  openAIResponder = () => {
    calls++;
    if (calls === 1) return new Response("unsupported field", { status: 400 });
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ route: "direct", reply: "OK" }) } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  await postWebhook([lineEvent()]);
  assert.equal(calls, 2);
  const bodies = fetchCalls
    .filter((c) => c.url.includes("llm.example.com"))
    .map((c) => JSON.parse(c.init.body));
  assert.ok(bodies[0].response_format);
  assert.equal(bodies[1].response_format, undefined);
  assert.equal(bodies[1].reasoning_effort, undefined);
  assert.equal(env.DB.requests.length, 0);
});

test("未知のプロバイダはGeminiへ黙って倒さずMuseへフォールバックする", async () => {
  env = makeEnv({ ROUTING_MODE: "gemini", LLM_PROVIDER: "unknown-provider" });
  await postWebhook([lineEvent()]);
  assert.equal(env.DB.requests.length, 1);
  assert.equal(env.DB.requests[0].progress, "llm_unknown_provider");
  assert.equal(fetchCalls.length, 0);
});

test("片方向分離: 振り分けLLMには自チャンネルだけ、Museには全履歴が渡る", async () => {
  env = makeEnv({ ROUTING_MODE: "gemini", GEMINI_API_KEY: "test-gemini-key" });
  const seed = [
    ["m1", "inbound", "user", "muse", "Muse宛ての質問", NOW - 5000],
    ["m2", "outbound", "muse", "muse", "秘密のタスクA", NOW - 4000],
    ["g1", "outbound", "gemini", "gemini", "Geminiだけの回答", NOW - 3000],
    ["u1", "inbound", "user", "gemini", "Gemini宛ての質問", NOW - 2500],
    ["u2", "inbound", "user", "gemini", "続きを教えて", NOW - 2000],
    ["g2", "outbound", "gemini", "gemini", "Geminiの続き回答", NOW - 1000],
  ];
  for (const [id, direction, sender_type, channel, body, created_at] of seed) {
    env.DB.messages.push({ id, session_id: "Uallowed", direction, sender_type, channel, body, created_at });
  }
  geminiResponder = geminiJson({ route: "muse", reason: "個人の予定" });
  await postWebhook([lineEvent({ message: { id: "msg-2", type: "text", text: "今日やることは" } })]);
  const call = fetchCalls.find((c) => c.url.includes("generativelanguage.googleapis.com"));
  assert.ok(call);
  const body = JSON.parse(call.init.body);
  const prompt = body.contents[0].parts[0].text;
  assert.equal(prompt.includes("秘密のタスクA"), false);
  assert.equal(prompt.includes("Muse宛ての質問"), false);
  assert.match(prompt, /Geminiだけの回答/);
  assert.match(prompt, /直前の担当: gemini/);
  assert.match(body.systemInstruction.parts[0].text, /今日やることは/);
  // Muse転送された発言はmuseチャンネルに紐づく
  const inbound = env.DB.messages.find((m) => m.body === "今日やることは");
  assert.equal(inbound.channel, "muse");
  // Museのclaim文脈にはGeminiの回答も含まれる（Sarashina→Museは許可）
  const claimRes = await handleRequest(museRequest("/api/muse/claim"), env, NOW);
  const claim = await claimRes.json();
  const bodies = claim.request.context.map((m) => m.body).join("\n");
  assert.match(bodies, /秘密のタスクA/);
  assert.match(bodies, /Geminiだけの回答/);
});

test("geminiモード: muse判定でPENDING登録される", async () => {
  env = makeEnv({ ROUTING_MODE: "gemini", GEMINI_API_KEY: "test-gemini-key" });
  geminiResponder = geminiJson({ route: "muse", reason: "個人の予定" });
  await postWebhook([lineEvent()]);
  assert.equal(env.DB.requests.length, 1);
  assert.equal(env.DB.requests[0].status, "PENDING");
});

test("geminiモード: Gemini障害時はmuseへフォールバックする", async () => {
  env = makeEnv({ ROUTING_MODE: "gemini", GEMINI_API_KEY: "test-gemini-key" });
  geminiResponder = () => new Response("error", { status: 503 });
  await postWebhook([lineEvent()]);
  assert.equal(env.DB.requests.length, 1);
  assert.equal(env.DB.requests[0].status, "PENDING");
});

test("geminiモード: 不正なスキーマ出力はmuseへフォールバックする", async () => {
  env = makeEnv({ ROUTING_MODE: "gemini", GEMINI_API_KEY: "test-gemini-key" });
  geminiResponder = geminiJson({ route: "direct" }); // reply 欠落
  await postWebhook([lineEvent()]);
  assert.equal(env.DB.requests.length, 1);
});

test("geminiモード: 明示的なMuse希望も単語一致ではなくLLMが判定する", async () => {
  env = makeEnv({ ROUTING_MODE: "gemini", GEMINI_API_KEY: "test-gemini-key" });
  geminiResponder = geminiJson({ route: "muse", reason: "Museへの依頼希望" });
  await postWebhook([
    lineEvent({ message: { id: "msg-9", type: "text", text: "Museに聞いて、明日の予定" } }),
  ]);
  assert.equal(env.DB.requests.length, 1);
  assert.equal(
    fetchCalls.filter((c) => c.url.includes("generativelanguage")).length,
    1,
  );
});

// ---------------------------------------------------------------------------
// pending / claim
// ---------------------------------------------------------------------------
test("pending: 無認証で真偽値と件数のみ返し、本文・IDを含まない", async () => {
  await postWebhook([lineEvent()]);
  const res = await handleRequest(
    new Request("https://worker.example/api/muse/pending"),
    env,
    NOW,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ["count", "has_pending"]);
  assert.equal(body.has_pending, true);
  assert.equal(body.count, 1);
  assert.ok(!JSON.stringify(body).includes("こんにちは"));
});

test("claim: 認証なし・誤った認証は401", async () => {
  await postWebhook([lineEvent()]);
  const noAuth = await handleRequest(museRequest("/api/muse/claim", { auth: null }), env, NOW);
  assert.equal(noAuth.status, 401);
  const badAuth = await handleRequest(museRequest("/api/muse/claim", { auth: "wrong" }), env, NOW);
  assert.equal(badAuth.status, 401);
  assert.equal(env.DB.requests[0].status, "PENDING");
});

test("claim: 排他制御され、二重claimでは同じ依頼が渡らない", async () => {
  await postWebhook([lineEvent()]);
  const first = await (await handleRequest(museRequest("/api/muse/claim"), env, NOW)).json();
  assert.ok(first.request);
  assert.equal(first.request.body, "こんにちは");
  const second = await (await handleRequest(museRequest("/api/muse/claim"), env, NOW)).json();
  assert.equal(second.request, null);
  assert.equal(env.DB.requests[0].status, "PROCESSING");
  assert.equal(env.DB.requests[0].attempts, 1);
});

test("claim: ロック期限切れのPROCESSINGは再取得でき、試行上限でFAILEDになる", async () => {
  await postWebhook([lineEvent()]);
  await handleRequest(museRequest("/api/muse/claim"), env, NOW);
  const afterLock = NOW + 11 * 60_000; // CLAIM_LOCK_MS(10分) 経過後
  const reclaim = await (
    await handleRequest(museRequest("/api/muse/claim"), env, afterLock)
  ).json();
  assert.ok(reclaim.request);
  assert.equal(reclaim.request.attempts, 2);
  // さらに期限切れ -> 3回目
  const t3 = afterLock + 11 * 60_000;
  await handleRequest(museRequest("/api/muse/claim"), env, t3);
  assert.equal(env.DB.requests[0].attempts, 3);
  // 上限到達後に期限切れ -> FAILED になり claim できない
  const t4 = t3 + 11 * 60_000;
  const res = await (await handleRequest(museRequest("/api/muse/claim"), env, t4)).json();
  assert.equal(res.request, null);
  assert.equal(env.DB.requests[0].status, "FAILED");
});

// ---------------------------------------------------------------------------
// result
// ---------------------------------------------------------------------------
async function claimOne(now = NOW) {
  const body = await (await handleRequest(museRequest("/api/muse/claim"), env, now)).json();
  return body.request;
}

test("result: 認証なしは401", async () => {
  await postWebhook([lineEvent()]);
  const req = await claimOne();
  const res = await handleRequest(
    museRequest("/api/muse/result", {
      auth: null,
      body: { request_id: req.id, text: "回答" },
    }),
    env,
    NOW,
  );
  assert.equal(res.status, 401);
  assert.equal(fetchCalls.length, 0);
});

test("result: Reply Token有効期限内はReply APIで送信しCOMPLETEDになる", async () => {
  await postWebhook([lineEvent()]);
  const req = await claimOne();
  const res = await handleRequest(
    museRequest("/api/muse/result", { body: { request_id: req.id, text: "回答です" } }),
    env,
    NOW + 30_000, // TTL 60秒以内
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).via, "reply");
  const reply = fetchCalls.find((c) => c.url.endsWith("/message/reply"));
  assert.ok(reply);
  assert.equal(JSON.parse(reply.init.body).messages[0].text, "回答です\n\n(muse)");
  assert.equal(env.DB.requests[0].status, "COMPLETED");
});

test("result: Reply Tokenが消費済みならPush APIへフォールバックする", async () => {
  await postWebhook([lineEvent()]);
  const req = await claimOne();
  lineResponder = (url) =>
    new Response("{}", { status: url.endsWith("/message/reply") ? 400 : 200 });
  const res = await handleRequest(
    museRequest("/api/muse/result", { body: { request_id: req.id, text: "回答です" } }),
    env,
    NOW + 30_000,
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).via, "push");
  assert.ok(fetchCalls.some((c) => c.url.endsWith("/message/push")));
  assert.equal(env.DB.requests[0].status, "COMPLETED");
});

test("result: Reply Token期限切れはPush APIで送信する", async () => {
  await postWebhook([lineEvent()]);
  const req = await claimOne();
  const res = await handleRequest(
    museRequest("/api/muse/result", { body: { request_id: req.id, text: "回答です" } }),
    env,
    NOW + 120_000, // TTL 経過後
  );
  assert.equal((await res.json()).via, "push");
  const push = fetchCalls.find((c) => c.url.endsWith("/message/push"));
  assert.ok(push);
  assert.equal(JSON.parse(push.init.body).to, "Uallowed");
});

test("result: 完了済みへの再送は重複送信されない", async () => {
  await postWebhook([lineEvent()]);
  const req = await claimOne();
  await handleRequest(
    museRequest("/api/muse/result", { body: { request_id: req.id, text: "回答" } }),
    env,
    NOW,
  );
  const callsAfterFirst = fetchCalls.length;
  const res = await handleRequest(
    museRequest("/api/muse/result", { body: { request_id: req.id, text: "回答" } }),
    env,
    NOW,
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).already_completed, true);
  assert.equal(fetchCalls.length, callsAfterFirst);
});

test("result: 長文は分割して送信される", async () => {
  await postWebhook([lineEvent()]);
  const req = await claimOne();
  const longText = "あ".repeat(12_000);
  const res = await handleRequest(
    museRequest("/api/muse/result", { body: { request_id: req.id, text: longText } }),
    env,
    NOW + 120_000,
  );
  const body = await res.json();
  assert.equal(body.chunks, 3);
  for (const call of fetchCalls) {
    for (const m of JSON.parse(call.init.body).messages) {
      assert.ok(m.text.length <= 5_000);
    }
  }
});

test("splitMessage: 改行優先で分割される", () => {
  const text = "a".repeat(60) + "\n" + "b".repeat(60);
  const chunks = splitMessage(text, 100);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0], "a".repeat(60));
});

// ---------------------------------------------------------------------------
// context / progress / notify / health
// ---------------------------------------------------------------------------
test("context: 認証付きで直近履歴が時系列順に返る", async () => {
  await postWebhook([lineEvent()]);
  const res = await handleRequest(
    museRequest("/api/muse/context?limit=10", { method: "GET" }),
    env,
    NOW,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].body, "こんにちは");
});

test("progress: 記録のみでLINE送信しない", async () => {
  await postWebhook([lineEvent()]);
  const req = await claimOne();
  const res = await handleRequest(
    museRequest("/api/muse/progress", {
      body: { request_id: req.id, progress: "調査中" },
    }),
    env,
    NOW,
  );
  assert.equal(res.status, 200);
  assert.equal(env.DB.requests[0].progress, "調査中");
  assert.equal(fetchCalls.length, 0);
});

test("notify: 許可ユーザーへPush送信する", async () => {
  const res = await handleRequest(
    museRequest("/api/muse/notify", { body: { text: "リマインダー" } }),
    env,
    NOW,
  );
  assert.equal(res.status, 200);
  const push = fetchCalls.find((c) => c.url.endsWith("/message/push"));
  assert.equal(JSON.parse(push.init.body).to, "Uallowed");
  assert.equal(JSON.parse(push.init.body).messages[0].text, "リマインダー\n\n(muse)");
});

test("health: okを返す", async () => {
  const res = await handleRequest(new Request("https://worker.example/health"), env, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});
