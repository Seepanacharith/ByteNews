# ByteNews
Next.js reader, NestJS API, MongoDB 8, Redis/BullMQ ingestion and a private FastAPI CPU inference service. The API serves the compiled reader at the same origin. Only the reader/API needs a public HTTPS domain.

## Start the services
Copy .env.example to .env, then run `docker compose up --build -d`. Open http://localhost:3000. Database and queue volumes persist across service restarts. Model weights are downloaded with pinned revisions and checked against SHA-256 hashes while building the inference image. The worker checks twelve RSS feeds every ten minutes. Articles appear as the first batch finishes.

## Railway
Create a project named bytenews. Provision MongoDB and Redis with persistent volumes in the same private network. Deploy the root Dockerfile as web, and deploy it again as worker with the start command `node build/worker.js`. Deploy the inference directory as a third service using its Dockerfile. Use the Railway-provided private database and Redis connection references in MONGODB_URI and REDIS_URL for web and worker. Set MODEL_ENDPOINTS on both to the private inference HTTP endpoint on port 7101. Comma-separated additional inference URLs support provider failover. Set PUBLIC_URL to the HTTPS web domain after generating it, and set PROXY_HOPS for the trusted proxy topology. Configure /api/health as the web service health check. Keep MongoDB, Redis and inference private. The web and inference services accept both IPv4 and IPv6 on Railway.

## Integrations
Anonymous sessions provide per-browser libraries. Readers can register a discoverable passkey under Preferences to sync their library across devices. To add a separate identity provider, configure an OIDC client with callback PUBLIC_URL/api/auth/callback. Verified OIDC email is required for email delivery. Configure SMTP_URL and ALERT_FROM for email alerts. Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT for Web Push. In-app alerts work without external credentials.
Configure a Stripe recurring price, API key and signed webhook at /api/billing/webhook to enable subscriptions. Subscribe the webhook to customer.subscription.created, updated and deleted. Plus increases the research question allowance. Set ADMIN_TOKEN in the host secret store and open /#admin for editorial review, queue counts and audit history.

## Data and retrieval
The worker deduplicates by canonical URL, derives topic suggestions and story embeddings with MiniLM, and groups similar reports within a four-day window. A dedicated queue ranks sentences from short reports with MiniLM and processes longer excerpts through DistilBART and source sentence selection. Publication uses the original publisher excerpt until processing completes. Short excerpts retain publisher wording. Sensitive or uncertain language enters editorial review. The desk retrieves by embeddings and lexical relevance over up to 650 recent published articles, then cites distinct source excerpts. Each article uses its publisher's feed image or page metadata. A missing or broken image leaves a text-only article. The NASA feature is credited at /images/credits.html.

## Personalized and translated reading

Open /#for-you to rank recent reporting using topic reactions (50%), interests (20%), recency (25%) and engagement and source coverage (5%). Disliked stories move to the bottom. Reactions persist on the MongoDB reader profile, including after guest sign-up. Open /#india for The Indian Express, The Times of India and BBC reporting.

Select Hindi, Telugu, Tamil, Bengali or Marathi on a card to translate its public headline and summary. Translation uses Google Translate with MyMemory as a fallback and caches results in Redis for seven days. These external services can rate-limit requests. English playback works without a translation service. The Docker image includes eSpeak NG for server-side narration in all six languages. A local Node run needs espeak-ng on PATH to enable playback.

Published IDs are broadcast through Redis to SSE clients. Reader and ingestion workloads use separate MongoDB connection pools. BullMQ handles backoff, retries and bounded concurrency. Failed jobs are retained for inspection. Model inference caches results and cools down failing endpoints. The editorial desk reports current queue counts, pending reviews and a snapshot of recent coverage. The research desk compares attributed reporting and highlights shared figures. Independent verification still requires checking the original sources.
