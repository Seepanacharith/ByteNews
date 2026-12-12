# ByteNews

ByteNews brings reporting from 12 RSS feeds into a personalized news reader. Follow a developing story across publishers, compare cited excerpts, or listen to a translated briefing in any of six languages.

[Open the live briefing](https://web-production-85b4300a.up.railway.app/#briefing) · [For You](https://web-production-85b4300a.up.railway.app/#for-you) · [India](https://web-production-85b4300a.up.railway.app/#india) · [Research desk](https://web-production-85b4300a.up.railway.app/#research)

## Try it

1. Open **India** for reporting from The Indian Express, The Times of India and BBC News. Each card links to its original article and uses a publisher photo when available.
2. Like or dislike a story, then open **For You**. Select **Inspect AI Weights** to see which topics are influencing the order. Tap a reaction again to remove it.
3. Choose English, Hindi, Telugu, Tamil, Bengali or Marathi on a story card. Press play to hear its headline and summary.
4. Open **Research desk** and ask a question about a recent event. Follow the numbered citations to compare up to three publishers.

Anonymous readers can save stories in their browser session. Register a passkey in **Preferences** to access the same library on another device.

## Low-cost deployment

The live site uses `BYTENEWS_MODE=free` on one web replica plus MongoDB. With that setting, the web process checks RSS feeds on visits to the feed, at most once per 30 minutes per process. It uses publisher excerpts, headline keyword grouping, keyword research and a bounded in-memory cache. Web Push and email jobs are paused. In-app publication events, translations, speech and MongoDB reader profiles stay available. New free-mode imports older than 30 days are retired unless saved, followed, held for review or moderated. Existing articles from before the switch are preserved.

To use this mode locally, set `BYTENEWS_MODE=free` in `.env` and run `docker compose up --build -d mongo web`. Run `BYTENEWS_MODE=free node tests/smoke.mjs` for checks. The health endpoint should report MongoDB and Memory. Switching the application mode does not change your hosting subscription. Check the [Railway plan](https://railway.com/workspace/plans) and monitor usage separately.

## Full deployment architecture

The public web service serves the Next.js reader and NestJS API on one origin. A separate worker collects stories every ten minutes. MongoDB, Redis and the Python inference service stay on the private network.

```mermaid
flowchart TB
    reader["Browser · React 19"] <-->|"HTTPS and live updates"| web["Web · Next.js 16 and NestJS"]
    feeds["Publisher RSS feeds"] --> worker["Worker · Node.js and BullMQ"]
    web <-->|"Stories and profiles"| db[("MongoDB 8")]
    worker -->|"Articles and story groups"| db
    web <-->|"Cache and events"| redis[("Redis 7")]
    worker <-->|"Queues and events"| redis
    web -->|"Search queries"| ai["FastAPI · MiniLM and DistilBART"]
    worker -->|"Embeddings and summaries"| ai
```

[Read the architecture guide](docs/architecture.md) for ranking, article processing, privacy boundaries and failure handling.

## Run locally

Install Docker with Compose v2.24 or newer. The inference image targets Linux x86-64 and downloads about 295 MiB of model and tokenizer files during its first build.

```sh
cp .env.example .env
docker compose up --build -d
docker compose ps
curl --fail http://localhost:3000/api/health
```

Open [localhost:3000](http://localhost:3000). The health endpoint checks MongoDB and Redis. The first news batch arrives after inference starts. To watch ingestion, run `docker compose logs -f worker`. Stop the stack with `docker compose down` to retain its database and queue volumes.

The core reader, model inference and English narration work without paid API keys. News ingestion and translated reading require internet access. The Docker image provides eSpeak NG for audio playback.

## Verify the application

With the local stack running and Node.js 24 installed, run the integration checks from the repository root.

```sh
node tests/smoke.mjs
```

The tests cover the reader shell, database health, session isolation, saved stories, reactions, request origin checks and language validation. [GitHub Actions](.github/workflows/check.yml) builds the application and runs the smoke tests against MongoDB and Redis on pushes and pull requests.

## Deploy the full stack on Railway

| Service | Build or image | Runtime |
| --- | --- | --- |
| Web | Root Dockerfile | `node build/main.js` with a public HTTPS domain |
| Worker | Root Dockerfile | Override the start command with `node build/worker.js` |
| Inference | [inference/Dockerfile](inference/Dockerfile) with `inference/` as build context | Private HTTP on port 7101 |
| MongoDB | MongoDB 8 | Persistent database volume |
| Redis | Redis 7 | Persistent storage and a no-eviction policy for BullMQ |

Set `MONGODB_URI`, `REDIS_URL` and `MODEL_ENDPOINTS` on both web and worker using private service addresses. Use the same `MONGODB_DATABASE` for both. Set `PUBLIC_URL` to the public web origin without a trailing slash, configure `PROXY_HOPS` for the trusted proxy chain and set the web health check to `/api/health`. Only the web service needs a public domain.

### Optional integrations

Keep credentials in the host secret store or an ignored local `.env` file. [The environment template](.env.example) lists the available settings.

| Feature | Configuration |
| --- | --- |
| Editorial review and queue dashboard | Set `ADMIN_TOKEN` and visit `/#admin` |
| OpenID Connect | Set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. Register `/api/auth/callback` at the public origin |
| Email alerts | Set `SMTP_URL` and `ALERT_FROM`. Delivery requires a verified account email |
| Web Push | Set the VAPID public key, private key and subject |
| Stripe subscriptions | Set the secret key, recurring price ID and webhook secret. Send subscription creation, update and deletion events to `/api/billing/webhook` |

## Sources and credits

Reporting and photographs belong to their respective publishers. Use **Full Article** for context and attribution. Summaries and machine translations can omit details or change meaning. See the [model notices](inference/MODEL_NOTICES.md) and [featured image credit](web/public/images/credits.html).

## Project history

ByteNews began as NewsSphere during December 10–12, 2026. The 45 commits labeled **Reconstruction** break the original snapshot into a step-by-step walkthrough. Their illustrative author dates span October 29 through December 12, 2026. All 45 were recorded on December 12. GitHub may show these dates on the contribution calendar even though the work took place over three days.

Run `git log --first-parent main` for the release history or `git log --reverse --format=fuller ce61c57` for the walkthrough with both timestamps.
