# agentic-intake-mcp

Dual-interface intake service for a generic B2B field-service workflow. Agents talk to it over MCP Streamable HTTP. Operators and backends talk to the same domain over a REST API. Both surfaces share validation, idempotency, persistence, and Stripe sandbox checkout.

This repository is a code showcase. All names, addresses, emails, and quote amounts are synthetic.

## Problem

Field-service desks still receive work as unstructured messages: a technician request, a site address buried in a paragraph, a follow-up that retries the same ticket. An agent can extract that intake, but the backend still has to enforce the boring production rules:

- authenticate callers
- validate payloads
- make retries safe
- persist state
- collect a sandbox payment
- accept Stripe webhooks without trusting the network

`agentic-intake-mcp` is that backend. It is small enough to read in one sitting and complete enough to deploy.

## Architecture

```mermaid
flowchart LR
  Agent["MCP client / agent"] -->|"POST /mcp JSON-RPC 2.0"| Worker["Cloudflare Worker<br/>Hono + Zod"]
  RestClient["REST client"] -->|"Bearer API key"| Worker
  Stripe["Stripe sandbox"] -->|"Stripe-Signature webhook"| Worker
  Worker --> Adapter{"StorageAdapter"}
  Adapter --> Memory["In-memory adapter<br/>local + tests"]
  Adapter --> Supabase["Supabase PostgREST<br/>production"]
  Worker --> Checkout["Stripe Checkout<br/>mock or sk_test"]
```

Request path:

1. `/health` is public. `/api/webhooks/stripe` is public only after HMAC verification.
2. `/api/*` and `/mcp` require `Authorization: Bearer <API_KEY>`.
3. Zod validates REST bodies, query strings, path params, and MCP tool arguments.
4. `POST /api/intakes` and `POST /api/checkout` honor `Idempotency-Key`.
5. Storage is selected at runtime: Supabase when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set, otherwise in-memory.
6. Checkout uses deterministic mock sessions when `STRIPE_SECRET_KEY` is unset, and Stripe's Checkout Sessions API when a `sk_test_...` key is present.

## Quickstart (zero secrets)

```bash
npm install
npm test
```

`npm test` uses the in-memory adapter and mock Stripe client. No Cloudflare, Supabase, or Stripe credentials are required.

Typecheck:

```bash
npm run typecheck
```

Local Worker (optional):

```bash
cp .env.example .dev.vars
npx wrangler dev
```

With no secrets, development mode accepts `Authorization: Bearer local-dev-api-key`.

## REST examples

```bash
export BASE=http://127.0.0.1:8787
export KEY=local-dev-api-key

curl -s "$BASE/health"

curl -s -X POST "$BASE/api/intakes" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: intake-demo-001" \
  -d '{
    "customerName": "Alex Rivera",
    "customerEmail": "alex.rivera@example.com",
    "serviceType": "hvac_maintenance",
    "siteAddress": "100 Industrial Way, Springfield",
    "description": "Seasonal rooftop unit inspection and filter replacement",
    "priority": "normal"
  }'

curl -s "$BASE/api/intakes" -H "Authorization: Bearer $KEY"

curl -s "$BASE/api/intakes/<intake-id>" -H "Authorization: Bearer $KEY"

curl -s -X POST "$BASE/api/checkout" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: checkout-demo-001" \
  -d '{"intakeId":"<intake-id>"}'
```

Natural-language intake is also accepted:

```bash
curl -s -X POST "$BASE/api/intakes" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "naturalLanguage": "Contact: Jordan Hale. Email jordan.hale@example.com. Need HVAC service at 42 Market Street tomorrow morning."
  }'
```

## MCP JSON-RPC examples

```bash
curl -s -X POST "$BASE/mcp" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2025-03-26",
      "capabilities": {},
      "clientInfo": { "name": "curl", "version": "1.0.0" }
    }
  }'

curl -s -X POST "$BASE/mcp" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

curl -s -X POST "$BASE/mcp" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

curl -s -X POST "$BASE/mcp" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "create_intake_request",
      "arguments": {
        "customerName": "Alex Rivera",
        "customerEmail": "alex.rivera@example.com",
        "serviceType": "plumbing_repair",
        "siteAddress": "100 Industrial Way, Springfield",
        "description": "Replace a failed shutoff valve",
        "idempotencyKey": "mcp-intake-001"
      }
    }
  }'
```

Tools:

| Tool | Purpose |
| --- | --- |
| `create_intake_request` | Structured or natural-language intake, optional `idempotencyKey` |
| `get_intake_status` | Fetch one intake by `intakeId` |
| `list_open_intakes` | List `received`, `quoted`, and `checkout_pending` work |
| `create_sandbox_checkout` | Create a Stripe sandbox Checkout Session for the quote |

`GET /mcp` returns `405` because this server does not offer a standalone SSE listen stream. JSON-RPC responses are returned as `application/json`.

## Stripe webhook verification

`POST /api/webhooks/stripe` verifies `Stripe-Signature: t=...,v1=...` with Web Crypto HMAC-SHA256, constant-time comparison, and a configurable timestamp tolerance (`STRIPE_WEBHOOK_TOLERANCE_SECONDS`, default 300). Duplicate `event.id` values are stored in `webhook_events` and acknowledged without re-applying side effects.

A local signed request can be generated in the test suite (`tests/webhook.test.ts`). In a deployed environment, point a Stripe test-mode endpoint at `/api/webhooks/stripe` and set `STRIPE_WEBHOOK_SECRET`.

## Supabase

1. Create a Supabase project.
2. Apply [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql).
3. Set Worker secrets:

```bash
npx wrangler secret put API_KEY
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler secret put STRIPE_SECRET_KEY   # optional; sk_test_... only
```

The Worker talks to Postgres through PostgREST (`/rest/v1`) with the service role key. Row Level Security is enabled on every table. `anon` and `authenticated` have no table grants. The service role is the only runtime principal.

## Cloudflare Workers

```bash
npx wrangler deploy
```

`wrangler.toml` sets a current compatibility date, source maps, and Workers observability (logs, traces, issues). Bind HTTP through the Worker fetch handler; Wrangler serves on the platform port. The filesystem is not used for persistence.

## Design tradeoffs

**Idempotency.** Clients retry. The store keys `(scope, key)` to a hash of the canonical request body and the original response. A replay with the same payload returns the cached response. A replay with a different payload returns `409`. Keys expire after 24 hours. The in-memory adapter is process-local; production retries need the Supabase table.

**Webhook replay protection.** Signature verification proves the payload was signed with the endpoint secret. The timestamp window limits how long a captured request remains useful. Event-id deduplication handles Stripe's at-least-once delivery after a successful verify. Tolerance `0` is rejected by falling back to 300 seconds, matching Stripe's guidance that a zero window disables the recency check.

**Storage adapter.** Tests and first-run demos should not require a database. The `StorageAdapter` interface keeps domain logic independent of PostgREST vs memory. The tradeoff is that the memory adapter is isolate-local and disappears on restart, which is acceptable for a demo and unacceptable for production. Production is the Supabase path.

**MCP + REST.** Agents and backends want different envelopes, not different business rules. MCP tool failures are returned as `isError: true` tool results so a model can recover. REST failures use HTTP status codes and a single JSON error envelope.

**Mock Stripe.** Unset `STRIPE_SECRET_KEY` keeps checkout deterministic and offline. Live keys (`sk_live_...`) are rejected so this showcase cannot accidentally create real charges.

## Project layout

```
src/                 Worker, MCP, REST, storage, Stripe
supabase/migrations  Production schema, indexes, RLS
tests/               Vitest coverage for protocol, auth, idempotency, webhooks
.github/workflows    CI: npm ci, typecheck, test
```

## License

MIT © 2026 Joshua Lawson
