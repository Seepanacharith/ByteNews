import { EventEmitter } from 'node:events';
import { Db } from 'mongodb';
import { Article, articles, readers } from './storage';
import { feeds, collect } from './feeds';
import { metadata } from './photos';
import { clean } from './feeds';

export const lite = process.env.BYTENEWS_MODE === 'free';
export interface Cache {
  get(key: string): Promise<string | null>;
  getdel(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}
// A single replica owns short-lived cache entries. Profiles and saved articles stay in MongoDB.
export class LocalCache extends EventEmitter implements Cache {
  private items = new Map<string, { value: string; until: number }>();
  async get(key: string) {
    const item = this.items.get(key);
    if (item && item.until > Date.now()) return item.value;
    this.items.delete(key);
    return null;
  }
  async getdel(key: string) {
    const result = this.get(key);
    this.items.delete(key);
    return result;
  }
  async set(key: string, value: string, _mode: 'EX', seconds: number) {
    if (this.items.size >= 1800 && !this.items.has(key))
      this.items.delete(this.items.keys().next().value!);
    this.items.set(key, { value, until: Date.now() + seconds * 1000 });
  }
  async del(key: string) {
    this.items.delete(key);
  }
  async ping() {
    return 'PONG';
  }
  async subscribe(_channel: string) {}
  async publish(channel: string, id: string) {
    this.emit('message', channel, id);
  }
  increment(key: string, seconds: number) {
    const item = this.items.get(key);
    if (!item || item.until <= Date.now()) {
      void this.set(key, '1', 'EX', seconds);
      return 1;
    }
    item.value = String(Number(item.value) + 1);
    return Number(item.value);
  }
}

const terms = (s: string) => new Set(s.toLowerCase().match(/[a-z]{4,}/g) || []);
let nextCheck = 0,
  running = false;
export const refreshing = () => running;
export function refresh(db: Db, cache: LocalCache) {
  if (running || Date.now() < nextCheck) return;
  running = true;
  nextCheck = Date.now() + 30 * 60000;
  void update(db, cache)
    .catch(() => {
      nextCheck = Date.now() + 300000;
      console.warn('Feed refresh deferred');
    })
    .finally(() => {
      running = false;
    });
}
async function update(db: Db, cache: LocalCache) {
  await db.collection('sessions').deleteMany({ expires: { $lte: new Date() } });
  const coll = articles(db);
  const recent = await coll
    .find({ status: 'published' }, { projection: { title: 1, group: 1, published: 1 } })
    .sort({ published: -1 })
    .limit(650)
    .toArray();
  const candidates = recent.map((a) => ({ ...a, keys: terms(a.title) }));
  let count = 0;
  const sources = db.collection<any>('sources');
  const batch = [...feeds];
  async function consume() {
    while (batch.length) {
      const f = batch.shift()!;
      const prev = await sources.findOne({ _id: f.url });
      if (prev?.checked && Date.now() - Number(prev.checked) < 25 * 60000) continue;
      try {
        const items = await collect(f);
        const seen = new Set(
          (
            await coll
              .find({ _id: { $in: items.map((i) => i.id) } }, { projection: { _id: 1 } })
              .toArray()
          ).map((a) => a._id),
        );
        for (const i of items) {
          if (seen.has(i.id) || Date.now() - Date.parse(i.published) > 30 * 86400000) continue;
          const summary =
            i.text || clean(await metadata(i.url, true).catch(() => undefined)).slice(0, 2300);
          if (!summary || summary === i.title) continue;
          const image = i.image || (await metadata(i.url).catch(() => undefined));
          const keys = terms(i.title);
          const match = candidates.find((c) => {
            if (Math.abs(Date.parse(i.published) - Date.parse(c.published)) > 4 * 86400000) return false;
            const common = [...keys].filter((k) => c.keys.has(k)).length;
            return common >= 3 && common >= 0.55 * Math.max(keys.size, c.keys.size);
          });
          const review =
            /\b(unconfirmed|unverified|rumou?rs?|graphic footage|alleged|sexual assault)\b/i.test(
              i.title + ' ' + summary,
            ) || summary.length < 22;
          const row: Article = {
            _id: i.id,
            group: match?.group || i.id,
            title: i.title,
            source: i.source,
            topic: i.topic,
            url: i.url,
            published: i.published,
            summary,
            ...(image ? { image } : {}),
            vector: [],
            status: review ? 'review' : 'published',
            views: 0,
            method: 'Publisher excerpt',
            inserted: new Date(),
          };
          const r = await coll.updateOne(
            { _id: i.id },
            { $setOnInsert: { ...row, liteImport: true } },
            { upsert: true },
          );
          if (!r.upsertedCount || review) continue;
          candidates.unshift({ ...row, keys });
          count++;
          await cache.del('feed:v1');
          if (Date.now() - Date.parse(i.published) < 6 * 3600000) await cache.publish('published', i.id);
        }
        await sources.updateOne(
          { _id: f.url },
          {
            $set: {
              checked: new Date(),
              state: 'ok',
              topic: f.topic,
              name: f.source,
              count: items.length,
            },
          },
          { upsert: true },
        );
      } catch {
        await sources.updateOne({ _id: f.url }, { $set: { state: 'retrying' } });
      }
    }
  }
  await Promise.all([consume(), consume(), consume()]);
  // Only retire old, unsaved free-mode imports. Keep pre-migration and reviewed content.
  const keep = await readers(db).distinct('saved'),
    following = await readers(db).distinct('follows');
  await coll.deleteMany({
    liteImport: true,
    status: 'published',
    published: { $lt: new Date(Date.now() - 30 * 86400000).toISOString() },
    _id: { $nin: keep },
    group: { $nin: following },
    audit: { $exists: false },
  });
  console.log('Reader refresh complete, published', count);
}
