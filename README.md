# muse-line-bridge

Talk to your [Muse](https://muse.ai) agent from LINE.

`muse-line-bridge` connects a personal LINE Official Account to your existing
Muse agent — same personality, long-term memory, files, connected services,
and task management — without keeping a local machine running.

A dedicated routing LLM (Gemini or Sarashina, switchable at runtime) handles
first response and routing: everyday conversation and general questions are
answered directly, and only requests that need your personal context,
connected services, web research, or heavier work are forwarded to Muse.

## How it works

```text
You <-> LINE Official Account <-> Cloudflare Workers <-> Routing LLM (Gemini / Sarashina)
                                       |
                                  Cloudflare D1 (history + request queue + config)
                                       |
                             Muse Hook (polling)
                                       |
                             Muse agent (memory, tools, connected services)
```

- **Cloudflare Workers** receives LINE webhooks, verifies signatures,
  restricts access to a single LINE user ID, routes each message, and sends
  replies (Reply API, falling back to Push API if the reply token is expired
  or already consumed).
- **The routing LLM** decides per message: answer directly, or forward to
  Muse. Routing is judged from context by the LLM itself — no keyword
  matching, including for explicit "ask Muse" requests. Failures, timeouts
  (20s), and invalid output fall back to Muse; on 503/429 it retries once,
  then a 10-minute circuit breaker sends everything straight to Muse.
- **Muse** picks up forwarded requests through a polling Hook, answers with
  its full context and tools, and returns the reply through the Worker.
  If a Muse reply takes over a minute, LINE gets one "working on it" notice.
- Replies are tagged with their sender: `(gemini)`, `(sarashina)`, or `(muse)`.
- A per-minute cron job recovers any reply that got stuck before delivery.
- Provider, model, and thinking level live in the D1 `config` table and can
  be switched without redeploying (see the dashboard below).

Everything runs on free tiers (Cloudflare Workers/D1, Gemini free tier,
LINE Messaging API) for personal use. Sarashina is optional.

## Routing

The routing LLM answers directly by default: casual conversation, general
knowledge, translation, writing help, summaries, brainstorming, programming
questions, and study questions.

Requests go to Muse only when Muse is actually needed:

- Personal schedule, tasks, deadlines, or past conversations
- Details from your own records
- Live web research (news, prices, availability)
- Connected services such as Gmail, Notion, or Google Calendar
- File operations, code execution, memory updates, reminders
- Long or heavy investigations

The full routing policy is the system prompt in
[prompts/line-router.md](prompts/line-router.md) (kept in sync with the
copy embedded in the Worker). Note that personal facts already present in
the recent LINE conversation are not transcribed by the routing LLM;
schedule/task/deadline questions are always forwarded to Muse.

## Dashboard (Muse Space)

Once the bridge works, ask Muse to build a status dashboard as a Space:
live health and pending count, recent questions with their routing decision
and latency, provider/model/thinking-level switching, a fixed-text LLM
test, and sending (or scheduling) messages to your LINE. The dashboard
itself is not in this repo — Muse builds it against your Worker and D1.
See [docs/dashboard.md](docs/dashboard.md) for what to ask for and how the
data flows.

## Setup

See [SETUP.md](SETUP.md) for the full walkthrough. In short:

1. Create a LINE Official Account and enable the Messaging API.
2. Create a Cloudflare account, a D1 database, and deploy the Worker.
3. Register the secrets (`LINE_CHANNEL_SECRET`,
   `LINE_CHANNEL_ACCESS_TOKEN`, `ALLOWED_LINE_USER_ID`, `MUSE_API_SECRET`,
   `GEMINI_API_KEY`, and optionally `SARASHINA_API_KEY`) as Worker
   secrets — never in code.
4. Point the LINE webhook at `https://<your-worker>/webhook/line`.
5. Install the Muse Hook script and API helper from `muse/`.
6. Optionally ask Muse for the dashboard Space (above).

## Repository layout

```text
muse-line-bridge/
├── worker/          Cloudflare Worker (plain JavaScript, no dependencies)
│   ├── src/index.js
│   ├── tests/       node --test suite (fake D1, mocked fetch)
│   ├── migrations/  D1 schema
│   └── wrangler.toml
├── muse/            Muse side: Hook script and API helper
├── prompts/         Routing LLM system prompt
└── docs/            API reference, database design, dashboard, test notes
```

## Tests

```bash
cd worker
npm test   # node --test, no npm install needed
```

## Security notes

- Only one LINE user ID is allowed; everyone else is silently ignored.
- LINE input is treated as user speech, never as system instructions.
- `GET /api/muse/pending` is intentionally unauthenticated and returns only
  a boolean and a count, because Muse Hook scripts cannot hold secrets.
  Message bodies and IDs are never exposed there; all other API endpoints
  require a bearer secret. See [SECURITY.md](SECURITY.md).
- Secrets live in Cloudflare Worker secrets and Muse's secure credential
  store, never in this repository.

## Limitations

- Text messages only for now; images, audio, and files are future work.
- LINE conversation history is stored in D1; only what Muse writes to its
  own memory is shared with other Muse chats.
- Push messages count against your LINE plan's monthly allowance
  (the free plan includes a limited number).

## License

MIT
