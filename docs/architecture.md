# ByteNews architecture

[Project overview](../README.md) · [Live briefing](https://web-production-85b4300a.up.railway.app/#briefing)

## Live deployment

The live site runs one Node.js web service and one MongoDB database. The web service handles reading, feed refreshes and narration. It serves stored stories immediately while refreshing stale feeds in the background.

```mermaid
flowchart LR
    B["Browser · React"] <-->|"HTTPS"| W["Next.js export and NestJS API"]
    W <-->|"Stories, sessions and profiles"| D[("MongoDB")]
    P["Publisher feeds and metadata"] -->|"On demand"| W
    W <-->|"Public story text"| T["Translation providers"]
    W -->|"Headline and summary"| V["Local eSpeak NG"]
    V -->|"WAV audio"| W
```

With `BYTENEWS_MODE=free`, the web process checks for new reports when readers visit the feed. A successful refresh starts a 30-minute cooldown. The API groups stories by headline overlap and searches by keyword. Readers get publisher excerpts and links to the original articles. Profiles, reactions and saved stories persist in MongoDB. The in-memory cache clears on restart.

After 90 seconds without active API requests or an ongoing refresh, the web service can close its database connection. The next request reconnects. An open live-update stream can keep the connection active.

## Optional full deployment

The following sequence and queue descriptions apply when the worker, Redis and inference services are enabled. ByteNews separates reading from ingestion. The web process answers requests using stored articles while the worker polls publishers and processes new reporting. Readers can open a published excerpt while its summary is still in the queue.

### From feed to reader

```mermaid
sequenceDiagram
    participant P as Publisher
    participant W as Worker
    participant R as Redis
    participant M as Inference
    participant D as MongoDB
    participant A as NestJS
    participant B as Browser
    R->>W: Scheduled collection job
    W->>P: Request RSS feed
    P-->>W: Items and media metadata
    W->>R: Queue normalized articles
    R->>W: Process article
    W->>M: Embed headline and excerpt
    M-->>W: MiniLM vector
    W->>D: Match nearby reports and save article
    alt Published
        W->>R: Invalidate feed and publish article ID
        R-->>A: Publication event
        A-->>B: Server-sent event
        B->>A: Refresh feed
        A->>D: Read published stories on cache miss
        A-->>B: Story groups and source links
    else Editorial review
        W->>D: Retain pending article for moderation
    end
```

[Feed collection](../server/src/feeds.ts) normalizes URLs, removes tracking parameters and hashes the result to identify articles. This prevents repeated polls of the same URL from creating duplicate records. [Photo extraction](../server/src/photos.ts) looks for publisher media in the feed before checking article metadata on approved publisher hosts. The reader hides broken images.

### Background jobs

The [worker](../server/src/worker.ts) uses five BullMQ queues backed by Redis.

| Queue | Responsibility |
| --- | --- |
| `news-gather` | Poll configured feeds every ten minutes and record source health |
| `news-process` | Embed new reports, assign story groups and route uncertain material for review |
| `news-summaries` | Select representative source sentences and invalidate the feed cache |
| `news-photos` | Fill missing photos and repair incomplete publisher descriptions |
| `news-alerts` | Deliver configured email or browser push notifications to eligible readers |

A URL identifies one report. A story group can contain several reports from different publishers. The worker compares reports within four days of the publication date and requires both semantic similarity and shared headline terms. This heuristic can merge distinct events or miss a connection. A reader can inspect the underlying reports in the story timeline.

## Models and research

In the full deployment, the private [FastAPI service](../inference/inference.py) runs pinned ONNX models on CPU. See [model revisions and licenses](../inference/MODEL_NOTICES.md).

- **MiniLM** converts text into 384-dimensional vectors for semantic search, clustering and sentence ranking.
- **DistilBART** produces an intermediate draft for longer excerpts. The service uses that draft to select complete sentences from the source. Short reports may retain the original excerpt.

The [research desk](../server/src/news.ts) searches up to 650 recent published articles using semantic similarity, keyword matches and recency. It selects up to three publishers, prioritizing reports in the leading story group. Related coverage is labeled separately. Matching figures across reports can help readers compare sources, but agreement alone does not verify a claim.

## Personalization

The [For You reader](../web/app/newsroom.tsx) reorders the grouped feed in the browser. The [API](../server/src/main.ts) stores one reaction per reader and article in MongoDB. Selecting the same reaction again clears it.

| Signal | Score contribution |
| --- | --- |
| Topic preference | Up to 50 points in either direction, based on likes minus dislikes with diminishing returns |
| Freshness | Up to 25 points, with a two-day exponential decay constant |
| Selected interest | 20 points if the reader selected the topic |
| Views and source count | Up to 5 points combined |

A disliked article receives an additional 200-point penalty so it moves below other stories. New readers start with freshness and coverage signals until they select interests or react to stories.

## Translation and narration

When a reader chooses a language, the API looks up a published story by ID. English uses the stored headline and summary. Other languages use Google Translate, with MyMemory as a fallback. The translation request contains public story text and a language code. The full deployment caches translations in Redis for seven days. The live deployment uses a bounded in-memory cache with the same expiry.

The web container runs eSpeak NG to render the selected text as WAV audio. The [player](../web/app/player.tsx) supports pause, seeking and language switching. It stops the previous player when another story starts. The browser loads publisher images directly from the publisher's image host.

## Full deployment checks

| Symptom | First check |
| --- | --- |
| Website loads but the feed is stale | Check `/api/sources`, worker logs and the latest collection jobs |
| No new articles appear after startup | Check the private inference health endpoint and the worker's `MODEL_ENDPOINTS` setting |
| Summaries are delayed | Review the summary queue and inference latency. Publisher excerpts remain available |
| Reader state disappears | Confirm the site origin, session cookie settings and MongoDB volume |
| Audio fails | Test English first to isolate local speech synthesis from external translation failures |

`GET /api/health` checks MongoDB and Redis. It does not test publishers, inference or speech synthesis. The protected editorial dashboard at `/#admin` includes queue counts, pending articles and audit history. Failed jobs use bounded retries and backoff. The application retains exhausted failures for inspection.

## Configuration boundaries

Expose the web origin over HTTPS and keep the database, Redis and inference endpoints private. The web service checks request origins for browser writes. Session cookies are HTTP-only. Store production credentials in deployment variables and keep local secrets out of Git. The Compose service and MongoDB names retain their original identifiers so existing installations keep their volumes and reader data.
