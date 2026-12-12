import { MongoClient, Db } from 'mongodb';
import { createHash, randomBytes } from 'node:crypto';
import { Request, Response } from 'express';
import Redis from 'ioredis';

export const topics = [
  'World',
  'Technology',
  'Business',
  'Climate',
  'Science',
  'Health',
  'India',
] as const;
export type Topic = (typeof topics)[number];
export type Article = {
  _id: string;
  title: string;
  summary: string;
  source: string;
  url: string;
  published: string;
  topic: Topic;
  group: string;
  image?: string;
  imageChecked?: Date;
  vector: number[];
  status: 'published' | 'review' | 'hidden';
  method: string;
  featured?: boolean;
  views: number;
  inserted: Date;
  reason?: string;
};
export type Reader = {
  _id: string;
  saved: string[];
  interests: Topic[];
  history: string[];
  feedback?: Record<string, { value: -1 | 1; topic: Topic }>;
  follows: string[];
  alerts: boolean;
  created: Date;
  email?: string;
  name?: string;
  premium?: boolean;
  stripeCustomer?: string;
  stripeUpdated?: number;
  identity?: string;
  push?: any;
};
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const redisUrl = () => process.env.REDIS_URL || 'redis://127.0.0.1:6379';
export function redis() {
  return new Redis(redisUrl(), { maxRetriesPerRequest: null, enableReadyCheck: false });
}
export async function openDatabase(background = false) {
  const client = new MongoClient(
    process.env.MONGODB_URI || process.env.MONGO_URL || 'mongodb://127.0.0.1:27017',
    { maxPoolSize: background ? 6 : 18, serverSelectionTimeoutMS: 8000 },
  );
  await client.connect();
  const db = client.db(process.env.MONGODB_DATABASE || 'newssphere');
  return { client, db };
}
export async function connectStore(background = false) {
  const { client, db } = await openDatabase(background);
  const indexes = await Promise.allSettled([
    db.collection('articles').createIndex({ status: 1, published: -1 }),
    db.collection('articles').createIndex({ group: 1, status: 1 }),
    db.collection('articles').createIndex({ title: 'text', summary: 'text' }),
    db.collection('events').createIndex({ time: 1 }, { expireAfterSeconds: 2592000 }),
    db.collection('sessions').createIndex({ expires: 1 }, { expireAfterSeconds: 0 }),
    db.collection('readers').createIndex({ identity: 1 }, { unique: true, sparse: true }),
  ]);
  let deferred = false;
  for (const index of indexes) {
    if (index.status === 'rejected') {
      const message = String(index.reason?.message || '');
      if (!message.includes('available disk space') || !message.includes('required minimum'))
        throw index.reason;
      deferred = true;
    }
  }
  if (deferred)
    console.warn('MongoDB deferred secondary indexes due to its volume headroom requirement.');
  // Session authorization checks expiry on each request. Reap expired rows even on small volumes without TTL indexes.
  const expire = () =>
    db
      .collection('sessions')
      .deleteMany({ expires: { $lte: new Date() } })
      .catch(() => console.warn('Session cleanup will retry'));
  void expire();
  if (process.env.BYTENEWS_MODE !== 'free') setInterval(expire, 3600000).unref();
  return { client, db };
}
export const articles = (db: Db) => db.collection<Article>('articles');
export const readers = (db: Db) => db.collection<Reader>('readers');
export function toPublic(a: Article) {
  const { vector, status, reason, inserted, imageChecked, ...visible } = a;
  return visible;
}
export function similarity(a: number[], b: number[]) {
  return a?.length && a.length === b?.length ? a.reduce((sum, n, i) => sum + n * b[i], 0) : 0;
}
export const unique = <T>(items: T[]) => Array.from(new Set(items));
export function safeHttp(value: unknown): string {
  try {
    const url = new URL(String(value));
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}
export async function issueSession(db: Db, res: Response, id: string) {
  const token = randomBytes(32).toString('base64url'),
    days = 90 * 86400000;
  await db
    .collection<any>('sessions')
    .insertOne({ _id: hash(token), reader: id, expires: new Date(Date.now() + days) });
  res.cookie('ns_reader', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE !== 'false',
    maxAge: days,
    path: '/',
  });
}
export async function readerFor(db: Db, req: Request, res: Response) {
  const raw = (req.headers.cookie || '').match(/(?:^|;\s*)ns_reader=([\w-]{43})(?:;|$)/)?.[1];
  if (raw) {
    const session = await db
      .collection<any>('sessions')
      .findOne({ _id: hash(raw), expires: { $gt: new Date() } });
    if (session) {
      const r = await readers(db).findOne({ _id: session.reader });
      if (r) return r;
    }
  }
  const reader: Reader = {
    _id: randomBytes(18).toString('hex'),
    saved: [],
    interests: [],
    history: [],
    follows: [],
    alerts: false,
    created: new Date(),
  };
  await readers(db).insertOne(reader);
  await issueSession(db, res, reader._id);
  return reader;
}
export async function featuredSeed(db: Db) {
  const item: Article = {
    _id: 'artemis-earthset',
    group: 'artemis-earthset',
    featured: true,
    title: 'Earthset, as seen from the far side of the Moon',
    summary:
      'The Artemis II crew photographed a crescent Earth slipping behind the lunar horizon during Orion’s April 6 flyby. NASA’s gallery also records the Moon’s far side and a solar eclipse from the crew’s perspective.',
    source: 'NASA',
    url: 'https://www.nasa.gov/gallery/lunar-flyby/',
    published: '2026-04-07T12:00:00.000Z',
    topic: 'Science',
    image: '/images/artemis-earthset.webp',
    method: 'Editorial brief',
    vector: [],
    views: 0,
    status: 'published',
    inserted: new Date(),
  };
  await articles(db).updateOne({ _id: item._id }, { $setOnInsert: item }, { upsert: true });
}

// Merge guest reactions when a reader signs in, keeping existing account votes.
export async function mergeFeedback(db: Db, guest: Reader, owner: string) {
  if (guest.identity || guest._id === owner || !guest.feedback) return;
  await readers(db).updateOne({ _id: owner }, [
    { $set: { feedback: { $mergeObjects: [{ $literal: guest.feedback }, '$feedback'] } } },
  ]);
  await readers(db).updateOne({ _id: guest._id }, { $unset: { feedback: '' } });
}
