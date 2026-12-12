import { metadata } from './photos';
import { Queue, Worker, Job } from 'bullmq';
import nodemailer from 'nodemailer';
import webpush from 'web-push';
import {
  Article,
  articles,
  connectStore,
  featuredSeed,
  readers,
  redis,
  similarity,
  topics,
  Topic,
  hash,
} from './storage';
import { feeds, collect, clean, Incoming, Feed } from './feeds';
import { infer } from './inference';

const opts = {
  attempts: 4,
  backoff: { type: 'exponential', delay: 2000, jitter: 0.35 },
  removeOnComplete: { age: 604800, count: 4000 },
  removeOnFail: { age: 2592000, count: 2000 },
};
const cache = redis();
const queue = (name: string) => new Queue(name, { connection: cache as any, defaultJobOptions: opts });
const summaries = queue('news-summaries');
const photos = queue('news-photos');
const gather = queue('news-gather'),
  processNews = queue('news-process'),
  deliver = queue('news-alerts');
const semantics = [
  'elections, international relations, government and politics',
  'artificial intelligence, technology, security and computer chips',
  'business, markets, trade, central banks and the economy',
  'environment, climate change, renewable energy and pollution',
  'scientific research, space, astronomy and physics',
  'medicine, public health, hospitals, treatment and disease',
];
const stamps = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .match(/[a-z]{4,}/g)
      ?.filter(
        (w) =>
          ![
            'about',
            'after',
            'before',
            'which',
            'these',
            'first',
            'their',
            'could',
            'people',
            'today',
            'says',
            'latest',
          ].includes(w),
      ),
  );
function groundedTerms(a: string, b: string) {
  const one = stamps(a),
    two = stamps(b);
  return [...one].filter((w) => two.has(w)).length;
}
async function main() {
  const { db } = await connectStore(true);
  await featuredSeed(db);
  let prototypes: number[][] = [];
  while (!prototypes.length) {
    prototypes =
      (await infer<{ vectors: number[][] }>(cache, 'embed', { texts: semantics }))?.vectors || [];
    if (!prototypes.length) {
      console.log('Waiting for the private inference service before consuming jobs');
      await new Promise((resolve) => setTimeout(resolve, 15000));
    }
  }
  const workers: Worker[] = [];
  const providerFailure = (msg: string) =>
    ['Embedding service unavailable', 'Summary provider unavailable'].includes(msg);
  // Requeue records stranded during a previous provider outage after the embedding service becomes ready.
  const failed = await processNews.getFailed(0, 1999);
  const reasons = new Map<string, number>();
  for (const job of failed) {
    if (providerFailure(job.failedReason)) {
      await job.retry('failed', { resetAttemptsMade: true });
    } else {
      const msg = (job.failedReason || 'Unknown')
        .replace(/(?:mongodb|redis):\/\/[^ ]+/g, '[connection]')
        .slice(0, 130);
      reasons.set(msg, (reasons.get(msg) || 0) + 1);
    }
  }
  if (failed.length)
    console.log(
      'Reviewed ' + failed.length + ' failed jobs; remaining causes: ' + JSON.stringify([...reasons]),
    );

  async function processItem(item: Incoming) {
    const collection = articles(db),
      before = await collection.findOne({ _id: item.id });
    if (!item.text) {
      if (before) return;
      item.text = clean(await metadata(item.url, true)).slice(0, 2300);
      if (!item.text || item.text === item.title) return;
    }
    const needsSummary = item.text.split(/\s+/).length >= 40 && /[.!?]\s+[A-Z0-9]/.test(item.text);
    const enqueueSummary = () =>
      summaries.add(
        'summarize',
        { id: item.id, text: item.text },
        { jobId: item.id, priority: Date.now() - Date.parse(item.published) < 86400000 ? 1 : 2 },
      );
    if (before) {
      if (needsSummary && before.method === 'Publisher excerpt') await enqueueSummary();
      return;
    }
    const input = (item.title + '. ' + item.text).slice(0, 3500);
    const embed = await infer<{ vectors: number[][] }>(cache, 'embed', { texts: [input] });
    if (!embed) throw new Error('Embedding service unavailable');
    const vector = embed.vectors[0],
      scores = prototypes.map((v) => similarity(vector, v));
    let topic: Topic = item.topic;
    if (topic === 'World' && scores.length && Math.max(...scores) > 0.35)
      topic = topics[scores.indexOf(Math.max(...scores))];
    const summary = item.text;
    const start = new Date(+new Date(item.published) - 4 * 86400000).toISOString(),
      end = new Date(+new Date(item.published) + 4 * 86400000).toISOString();
    const candidates = await collection
      .find(
        { published: { $gte: start, $lte: end }, status: 'published' },
        { projection: { group: 1, title: 1, vector: 1, source: 1 } },
      )
      .sort({ published: -1 })
      .limit(550)
      .toArray();
    const similar = candidates
      .map((a) => ({ a, s: similarity(vector, a.vector) }))
      .filter((x) => x.s > 0.66 && groundedTerms(x.a.title, item.title) >= 2)
      .sort((a, b) => b.s - a.s)[0];
    const uncertain =
      /\b(unconfirmed|unverified|rumou?rs?|graphic footage|alleged|sexual assault)\b/i.test(input) ||
      summary.length < 22;
    const article: Article = {
      _id: item.id,
      group: similar?.a.group || item.id,
      title: item.title,
      summary,
      source: item.source,
      ...(item.image ? { image: item.image } : {}),
      url: item.url,
      published: item.published,
      topic,
      vector,
      status: uncertain ? 'review' : 'published',
      views: 0,
      method: 'Publisher excerpt',
      inserted: new Date(),
      ...(uncertain ? { reason: 'Sensitive or uncertain source language' } : {}),
    };
    const up = await collection.updateOne(
      { _id: article._id },
      { $setOnInsert: article },
      { upsert: true },
    );
    if (!article.image)
      await photos.add('photo', { id: article._id }, { jobId: article._id, priority: 1 });
    if (needsSummary) await enqueueSummary();
    if (!up.upsertedCount) return;
    if (article.status === 'published') {
      await cache.del('feed:v1');
      await cache.publish('published', article._id);
      if (Date.now() - Date.parse(article.published) > 6 * 3600000) return;
      const subscribers = readers(db).find(
        {
          alerts: true,
          $or: [{ interests: topic }, { follows: article.group }],
          $and: [{ $or: [{ email: { $exists: true } }, { push: { $exists: true } }] }],
        },
        { projection: { _id: 1, email: 1, push: 1 } },
      );
      for await (const reader of subscribers)
        for (const channel of ['email', 'push'] as const)
          if (reader[channel])
            await deliver.add(
              channel,
              { reader: reader._id, id: article._id },
              { jobId: hash(reader._id + article._id + channel) },
            );
    }
  }
  workers.push(
    new Worker(
      'news-gather',
      async (job: Job<Feed>) => {
        const items = await collect(job.data);
        // Revisit older records even when BullMQ has already completed their ingestion jobs.
        const updates = items
          .filter((item) => item.image || item.topic === 'India')
          .map((item) => ({
            updateOne: {
              filter: { _id: item.id },
              update: {
                $set: {
                  ...(item.image ? { image: item.image } : {}),
                  ...(item.topic === 'India' ? { topic: item.topic } : {}),
                },
              },
            },
          }));
        if (updates.length) {
          const changed = await articles(db).bulkWrite(updates, { ordered: false });
          if (changed.modifiedCount) await cache.del('feed:v1');
        }
        if ((await processNews.count()) > 1500) throw new Error('Ingestion queue at capacity');
        await processNews.addBulk(
          items.map((item, i) => ({
            name: 'enrich',
            data: item,
            opts: { jobId: item.id, priority: 1 + i },
          })),
        );
        await db.collection<any>('sources').updateOne(
          { _id: job.data.url },
          {
            $set: {
              name: job.data.source,
              topic: job.data.topic,
              checked: new Date(),
              count: items.length,
              state: 'ok',
            },
          },
          { upsert: true },
        );
      },
      { connection: redis() as any, concurrency: 3 },
    ),
  );
  const processor = new Worker(
    'news-process',
    async (job) => {
      try {
        await processItem(job.data);
        await db.collection('deadletters').deleteOne({ queue: 'news-process', job: job.id });
      } catch (e) {
        if (e instanceof Error && providerFailure(e.message)) {
          await processor.rateLimit(6500);
          throw Worker.RateLimitError();
        }
        throw e;
      }
    },
    { connection: redis() as any, concurrency: 1, limiter: { max: 30, duration: 1000 } },
  );
  workers.push(processor);
  const summarizer = new Worker(
    'news-summaries',
    async (job) => {
      const { id, text } = job.data;
      const article = await articles(db).findOne(
        { _id: id },
        { projection: { url: 1, vector: 1, method: 1, status: 1 } },
      );
      if (
        !article ||
        article.status === 'hidden' ||
        article.method !== 'Publisher excerpt' ||
        article.url.includes('/aeronautics-stem/')
      )
        return;
      const sentences: string[] = text
        .trim()
        .split(/(?<=[.!?])\s+(?=[A-Z0-9“])/)
        .filter((s: string) => s.length > 28);
      let result: { summary: string; method: string } | null = null;
      if (text.split(/\s+/).length < 130 && sentences.length >= 2 && article.vector.length) {
        // Rank intact short-form source sentences against the stored headline and excerpt embedding.
        const ranked = await infer<{ vectors: number[][] }>(cache, 'embed', {
          texts: sentences.slice(0, 12),
        });
        if (ranked) {
          const scores = ranked.vectors.map(
            (v, i) => similarity(article.vector, v) + (i === 0 ? 0.06 : 0),
          );
          result = {
            summary: sentences[scores.indexOf(Math.max(...scores))],
            method: 'source-grounded-selection',
          };
        }
      }
      if (!result)
        result = await infer<{ summary: string; method: string }>(cache, 'summarize', { text });
      if (!result) {
        await summarizer.rateLimit(15000);
        throw Worker.RateLimitError();
      }
      if (result.method === 'source-grounded-selection') {
        await articles(db).updateOne(
          { _id: id, method: 'Publisher excerpt' },
          { $set: { summary: result.summary, method: 'AI-selected source excerpts' } },
        );
        await cache.del('feed:v1');
      }
      await db.collection('deadletters').deleteOne({ queue: 'news-summaries', job: job.id });
    },
    { connection: redis() as any, concurrency: 1, limiter: { max: 8, duration: 1000 } },
  );
  workers.push(summarizer);
  workers.push(
    new Worker(
      'news-alerts',
      async (job: Job) => {
        const r = await readers(db).findOne({ _id: job.data.reader, alerts: true }),
          a = await articles(db).findOne({ _id: job.data.id, status: 'published' });
        if (!r || !a || (!r.follows.includes(a.group) && !r.interests.includes(a.topic))) return;
        if (job.name === 'email' && r.email && process.env.SMTP_URL) {
          await nodemailer.createTransport(process.env.SMTP_URL).sendMail({
            from: process.env.ALERT_FROM,
            to: r.email,
            subject: 'ByteNews | ' + a.title,
            text: a.summary + '\n\n' + a.source + '\n' + a.url,
          });
        }
        if (job.name === 'push' && r.push && process.env.VAPID_PRIVATE_KEY) {
          webpush.setVapidDetails(
            process.env.VAPID_SUBJECT!,
            process.env.VAPID_PUBLIC_KEY!,
            process.env.VAPID_PRIVATE_KEY,
          );
          try {
            await webpush.sendNotification(
              r.push,
              JSON.stringify({ title: a.title, body: a.source, id: a._id }),
            );
          } catch (e: any) {
            if ([404, 410].includes(e.statusCode)) {
              await readers(db).updateOne({ _id: r._id }, { $unset: { push: '' } });
              return;
            }
            throw e;
          }
        }
      },
      { connection: redis() as any, concurrency: 2, limiter: { max: 10, duration: 1000 } },
    ),
  );
  workers.push(
    new Worker(
      'news-photos',
      async (job) => {
        if (job.name === 'description') {
          const article = await articles(db).findOne({
            _id: job.data.id,
            status: 'published',
            method: 'Publisher excerpt',
          });
          if (!article) return;
          const summary = clean(await metadata(article.url, true)).slice(0, 2300);
          const replacement = summary.length > article.summary.length ? summary : clean(article.summary);
          if (replacement !== article.summary) {
            await articles(db).updateOne(
              { _id: article._id, summary: article.summary },
              { $set: { summary: replacement } },
            );
            await cache.del('feed:v1');
          }
          return;
        }
        const row = await articles(db).findOne(
          { _id: job.data.id, image: { $exists: false } },
          { projection: { url: 1 } },
        );
        if (!row) return;
        const image = await metadata(row.url);
        await articles(db).updateOne(
          { _id: row._id, image: { $exists: false } },
          { $set: { imageChecked: new Date(), ...(image ? { image } : {}) } },
        );
        if (image) await cache.del('feed:v1');
      },
      { connection: redis() as any, concurrency: 2, limiter: { max: 2, duration: 1000 } },
    ),
  );
  workers.forEach((w) => {
    w.on('error', (e) => console.error(w.name, e.message));
    w.on('failed', async (job, e) => {
      if (!job) return;
      if (job.attemptsMade >= (job.opts.attempts || 1))
        await db
          .collection('deadletters')
          .updateOne(
            { queue: w.name, job: job.id },
            { $set: { message: e.message.slice(0, 240), time: new Date() } },
            { upsert: true },
          );
      if (w.name === 'news-gather')
        await db
          .collection<any>('sources')
          .updateOne(
            { _id: job.data.url },
            { $set: { state: 'retrying', checked: new Date(), name: job.data.source } },
            { upsert: true },
          );
    });
  });
  // Reconcile any successful retries completed by an older worker during a rolling deployment.
  for await (const record of db.collection('deadletters').find({ queue: 'news-process' })) {
    if (await articles(db).findOne({ _id: record.job }, { projection: { _id: 1 } })) {
      await db.collection('deadletters').deleteOne({ _id: record._id });
    }
  }
  // A few early India records used the shorter, truncated SEO description.
  const incomplete = await articles(db)
    .find(
      {
        status: 'published',
        method: 'Publisher excerpt',
        source: 'The Times of India',
        summary: /[^.!?…”’]$|&#x27;/,
      },
      { projection: { _id: 1 } },
    )
    .sort({ published: -1 })
    .limit(50)
    .toArray();
  await photos.addBulk(
    incomplete.map((a) => ({
      name: 'description',
      data: { id: a._id },
      opts: { jobId: 'excerpt-v2-' + a._id, priority: 2, delay: 20000 },
    })),
  );
  const missing = await articles(db)
    .find(
      {
        status: 'published',
        image: { $exists: false },
        imageChecked: { $exists: false },
        url: { $not: /\/aeronautics-stem\// },
      },
      { projection: { topic: 1 } },
    )
    .sort({ published: -1 })
    .limit(500)
    .toArray();
  await photos.addBulk(
    missing.map((a) => ({
      name: 'photo',
      data: { id: a._id },
      opts: { jobId: a._id, priority: a.topic === 'Climate' ? 2 : 3 },
    })),
  );
  for (const feed of feeds) {
    const key = hash(feed.url).slice(0, 16);
    await gather.upsertJobScheduler(
      'rss-' + key,
      { every: 600000 },
      { name: 'collect', data: feed, opts },
    );
    await gather.add('collect', feed, { jobId: key + '-' + Math.floor(Date.now() / 600000) });
  }
  console.log('Ingestion worker ready with ' + feeds.length + ' source feeds');
  const stop = async () => {
    await Promise.all(workers.map((w) => w.close()));
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
