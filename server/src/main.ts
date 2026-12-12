import 'reflect-metadata';
import { LocalCache, lite, refresh, refreshing } from './lite';
import { NestFactory } from '@nestjs/core';
import {
  Controller,
  Module,
  Get,
  Put,
  Post,
  Body,
  Query,
  Param,
  Req,
  Res,
  Delete,
  UnauthorizedException,
  BadRequestException,
  ServiceUnavailableException,
  NotFoundException,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import express from 'express';
import { join } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  mergeFeedback,
  connectStore,
  openDatabase,
  readerFor,
  issueSession,
  readers,
  articles,
  redis,
  topics,
  Topic,
  toPublic,
  featuredSeed,
  hash,
} from './storage';
import { translated, audio } from './language';
import { News } from './news';
import { Queue } from 'bullmq';
import Stripe from 'stripe';
import * as passkey from './passkey';

let store: Awaited<ReturnType<typeof connectStore>>, news: News;
const cache = lite ? new LocalCache() : redis();
const broker = cache instanceof LocalCache ? cache : redis();
const streams = new Set<Response>();
const pushKey = () =>
  process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? process.env.VAPID_PUBLIC_KEY : '';
const signedIn = () =>
  Boolean(
    process.env.OIDC_ISSUER &&
    process.env.OIDC_CLIENT_ID &&
    process.env.OIDC_CLIENT_SECRET &&
    process.env.PUBLIC_URL,
  );
const billing = () =>
  Boolean(
    process.env.STRIPE_SECRET_KEY &&
    process.env.STRIPE_PRICE_ID &&
    process.env.STRIPE_WEBHOOK_SECRET &&
    process.env.PUBLIC_URL,
  );
function dto(r: any) {
  return {
    saved: r.saved,
    feedback: r.feedback || {},
    interests: r.interests,
    history: r.history,
    follows: r.follows,
    alerts: r.alerts,
    name: r.name || 'Reader',
    email: r.email || '',
    authenticated: !!r.identity,
    premium: !!r.premium,
    signIn: signedIn(),
    billing: billing(),
    pushKey: lite ? '' : pushKey(),
    pushEnabled: !!r.push,
    emailAlerts: !lite && !!(process.env.SMTP_URL && r.email),
  };
}
function user(req: Request, res: Response) {
  return readerFor(store.db, req, res);
}
function admin(req: Request) {
  const expected = process.env.ADMIN_TOKEN,
    actual = req.headers.authorization?.replace(/^Bearer /, '');
  if (!expected || !actual || !timingSafeEqual(Buffer.from(hash(expected)), Buffer.from(hash(actual))))
    throw new UnauthorizedException('Admin credentials required');
}
function validateId(id: string) {
  if (!/^[a-z0-9-]{4,65}$/.test(id)) throw new BadRequestException('Invalid story identifier');
}
async function limit(key: string, n: number, secs: number) {
  const value =
    cache instanceof LocalCache
      ? cache.increment(key, secs)
      : await cache.eval(
          "local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],ARGV[1]) end; return n",
          1,
          key,
          String(secs),
        );
  if (Number(value) > n) throw new HttpException('Please wait before trying again.', 429);
}
async function oidcConfig() {
  if (!signedIn()) throw new ServiceUnavailableException('Sign-in is not configured.');
  const oauth = await import('openid-client');
  return {
    oauth,
    config: await oauth.discovery(
      new URL(process.env.OIDC_ISSUER!),
      process.env.OIDC_CLIENT_ID!,
      process.env.OIDC_CLIENT_SECRET!,
    ),
  };
}
@Controller('api')
class Api {
  @Get('health') async health() {
    await store.db.command({ ping: 1 });
    await cache.ping();
    return { status: 'ok', database: 'MongoDB', cache: lite ? 'Memory' : 'Redis' };
  }
  @Get('me') async me(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return dto(await user(req, res));
  }
  @Get('feed') async feed(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query('topic') topic = '',
    @Query('sort') sort = 'top',
    @Query('only') only = '',
  ) {
    if (cache instanceof LocalCache) refresh(store.db, cache);
    return news.feed(await user(req, res), topic, sort, only);
  }

  @Put('reactions/:id') async react(
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    validateId(id);
    const value = body?.value;
    if (![-1, 0, 1].includes(value)) throw new BadRequestException('Invalid reaction.');
    await limit('vote:' + req.ip, 120, 60);
    const reader = await user(req, res);
    const a = await articles(store.db).findOne(
      { _id: id, status: 'published' },
      { projection: { topic: 1 } },
    );
    if (!a) throw new NotFoundException();
    if (value && !reader.feedback?.[id] && Object.keys(reader.feedback || {}).length >= 1000)
      throw new BadRequestException('Remove an old reaction before adding another.');
    const key = 'feedback.' + id;
    await readers(store.db).updateOne(
      { _id: reader._id },
      value ? { $set: { [key]: { value, topic: a.topic } } } : { $unset: { [key]: '' } },
    );
    return {
      value,
      topic: a.topic,
      likes: await readers(store.db).countDocuments({ [key + '.value']: 1 }),
    };
  }
  @Get('stories/:id/:format') async listen(
    @Param('id') id: string,
    @Param('format') format: string,
    @Query('lang') lang = 'en',
    @Req() req: Request,
    @Res() res: Response,
  ) {
    validateId(id);
    if (format !== 'audio' && format !== 'translation') throw new NotFoundException();
    await limit('speech:' + req.ip, 80, 60);
    const story = await articles(store.db).findOne({ _id: id, status: 'published' });
    if (!story) throw new NotFoundException();
    const result = await translated(cache, story, lang);
    res.set('Cache-Control', 'private, max-age=1800');
    if (format === 'translation') return res.json(result);
    const data = await audio(result, lang);
    res.type('audio/wav').send(data);
  }
  @Get('stories/:id') async detail(@Param('id') id: string) {
    validateId(id);
    return news.detail(id);
  }
  @Post('stories/:id/read') async read(
    @Param('id') id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    validateId(id);
    const r = await user(req, res);
    if (!(await articles(store.db).countDocuments({ _id: id, status: 'published' })))
      throw new NotFoundException();
    const hit = await readers(store.db).updateOne(
      { _id: r._id, history: { $ne: id } },
      { $push: { history: { $each: [id], $slice: -250 } } },
    );
    if (hit.modifiedCount) await articles(store.db).updateOne({ _id: id }, { $inc: { views: 1 } });
    return { ok: true };
  }
  @Get('following')
  async following(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await user(req, res);
    const rows = await articles(store.db)
      .find({ group: { $in: r.follows }, status: 'published' })
      .sort({ published: -1 })
      .toArray();
    const seen = new Set<string>();
    return rows
      .filter((a) => {
        if (seen.has(a.group)) return false;
        seen.add(a.group);
        return true;
      })
      .map(toPublic);
  }
  @Get('saved') async saved(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await user(req, res),
      rows = await articles(store.db)
        .find({ _id: { $in: r.saved }, status: 'published' })
        .toArray();
    return r.saved
      .slice()
      .reverse()
      .flatMap((id) => {
        const a = rows.find((x) => x._id === id);
        return a ? [toPublic(a)] : [];
      });
  }
  @Put('reader/:kind/:id') async toggle(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!['saved', 'follows'].includes(kind) || typeof body?.enabled !== 'boolean')
      throw new BadRequestException();
    validateId(id);
    const r = await user(req, res),
      q = kind === 'saved' ? { _id: id } : { group: id };
    if (body.enabled && !(await articles(store.db).countDocuments({ ...q, status: 'published' })))
      throw new NotFoundException();
    const key = kind as 'saved' | 'follows';
    if (body.enabled && r[key].length >= 1000 && !r[key].includes(id))
      throw new BadRequestException('Library limit reached.');
    await readers(store.db).updateOne(
      { _id: r._id },
      body.enabled ? { $addToSet: { [key]: id } } : { $pull: { [key]: id } },
    );
    return dto(await readers(store.db).findOne({ _id: r._id }));
  }
  @Put('preferences') async prefs(
    @Body() b: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (
      !Array.isArray(b?.interests) ||
      b.interests.length > topics.length ||
      !b.interests.every((t: Topic) => topics.includes(t)) ||
      typeof b.alerts !== 'boolean'
    )
      throw new BadRequestException('Invalid preferences.');
    const r = await user(req, res);
    return dto(
      await readers(store.db).findOneAndUpdate(
        { _id: r._id },
        { $set: { interests: [...new Set<Topic>(b.interests)], alerts: b.alerts } },
        { returnDocument: 'after' },
      ),
    );
  }
  @Put('push') async push(
    @Body() b: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await user(req, res);
    if (b?.subscription === null) {
      await readers(store.db).updateOne({ _id: r._id }, { $unset: { push: '' } });
      return { ok: true };
    }
    if (!pushKey()) throw new ServiceUnavailableException('Push delivery is not configured.');
    const s = b?.subscription;
    if (
      typeof s?.endpoint !== 'string' ||
      s.endpoint.length > 2500 ||
      !/^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\//.test(
        s.endpoint,
      ) ||
      !/^[-_A-Za-z0-9]{87}$/.test(s.keys?.p256dh) ||
      !/^[-_A-Za-z0-9]{22}$/.test(s.keys?.auth)
    )
      throw new BadRequestException('Unsupported push subscription.');
    await readers(store.db).updateOne(
      { _id: r._id },
      { $set: { push: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } } } },
    );
    return { ok: true };
  }
  @Get('search') async search(@Query('q') q = '', @Req() req: Request) {
    await limit('search:' + req.ip, 80, 60);
    return news.retrieve(q);
  }
  @Post('research') async research(
    @Body() b: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (typeof b?.question !== 'string') throw new BadRequestException();
    const r = await user(req, res);
    await limit('research:' + req.ip, 80, 60);
    await limit('ask:' + r._id, r.premium ? 100 : 20, 3600);
    return news.research(b.question);
  }
  @Get('events') async events(@Req() req: Request, @Res() res: Response) {
    await user(req, res);
    if (streams.size >= 1000) throw new ServiceUnavailableException();
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write(': connected\n\n');
    streams.add(res);
    const timer = setInterval(() => res.write(': heartbeat\n\n'), 25000);
    res.on('close', () => {
      clearInterval(timer);
      streams.delete(res);
    });
  }
  @Get('sources') async sources() {
    return store.db
      .collection('sources')
      .find({}, { projection: { name: 1, topic: 1, checked: 1, count: 1, state: 1 } })
      .sort({ name: 1 })
      .toArray();
  }
  @Get('admin') async dashboard(@Req() req: Request) {
    admin(req);
    const qs = lite
      ? []
      : ['news-gather', 'news-process', 'news-summaries', 'news-photos', 'news-alerts'];
    const queues = await Promise.all(
      qs.map(async (name) => {
        const queue = new Queue(name, { connection: cache as any });
        try {
          return {
            name,
            ...(await queue.getJobCounts(
              'waiting',
              'active',
              'failed',
              'completed',
              'delayed',
              'prioritized',
            )),
          };
        } finally {
          await queue.close();
        }
      }),
    );
    return {
      queues,
      analytics: await news.analytics(),
      review: (await articles(store.db).find({ status: 'review' }).limit(50).toArray()).map((a) => ({
        ...toPublic(a),
        reason: a.reason,
      })),
      audit: await store.db.collection('audit').find().sort({ time: -1 }).limit(30).toArray(),
      dead: await store.db.collection('deadletters').countDocuments(),
    };
  }
  @Post('admin/:id') async moderate(@Param('id') id: string, @Body() b: any, @Req() req: Request) {
    admin(req);
    validateId(id);
    if (!['published', 'hidden'].includes(b?.status)) throw new BadRequestException();
    const a = await articles(store.db).findOneAndUpdate(
      { _id: id, status: 'review' },
      {
        $set: { status: b.status },
        $push: { audit: { from: 'review', status: b.status, time: new Date(), actor: 'administrator' } },
      } as any,
      { returnDocument: 'after' },
    );
    if (!a) throw new NotFoundException('Review already resolved.');
    await store.db
      .collection('audit')
      .insertOne({ id, title: a.title, status: b.status, time: new Date() });
    await cache.del('feed:v1');
    if (b.status === 'published') await cache.publish('published', id);
    return { ok: true };
  }
  @Post('passkey/options/:mode')
  async passkeyOptions(
    @Param('mode') mode: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await limit('key:' + req.ip, 40, 60);
    return passkey.options(cache, await user(req, res), mode);
  }
  @Post('passkey/verify')
  async verifyPasskey(
    @Body() body: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return passkey.finish(store.db, cache, await user(req, res), req, res, body);
  }
  @Get('auth/login') async login(@Req() req: Request, @Res() res: Response) {
    const { oauth, config } = await oidcConfig(),
      r = await user(req, res);
    if (r.identity) throw new BadRequestException('Sign out before switching accounts.');
    const verifier = oauth.randomPKCECodeVerifier(),
      state = oauth.randomState(),
      nonce = oauth.randomNonce();
    await cache.set('oidc:' + state, JSON.stringify({ verifier, nonce, reader: r._id }), 'EX', 600);
    res.redirect(
      oauth.buildAuthorizationUrl(config, {
        redirect_uri: process.env.PUBLIC_URL + '/api/auth/callback',
        scope: 'openid profile email',
        code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        state,
        nonce,
      }).href,
    );
  }
  @Get('auth/callback') async callback(@Req() req: Request, @Res() res: Response) {
    const { oauth, config } = await oidcConfig(),
      r = await user(req, res),
      url = new URL(req.originalUrl, process.env.PUBLIC_URL),
      state = url.searchParams.get('state') || '',
      value = await cache.getdel('oidc:' + state);
    if (!value) throw new UnauthorizedException();
    const token = JSON.parse(value);
    if (token.reader !== r._id) throw new UnauthorizedException();
    const result = await oauth.authorizationCodeGrant(config, url, {
      pkceCodeVerifier: token.verifier,
      expectedState: state,
      expectedNonce: token.nonce,
    });
    const claims = result.claims();
    if (!claims?.sub) throw new UnauthorizedException();
    const identity = hash(claims.iss + '|' + claims.sub);
    const account = await readers(store.db).findOne({ identity });
    const id = account?._id || hash('account:' + identity);
    await readers(store.db).updateOne(
      { _id: id },
      {
        $setOnInsert: { created: new Date(), history: [], alerts: false },
        $set: {
          identity,
          name: String(claims.name || 'Reader').slice(0, 100),
          ...(claims.email_verified === true && typeof claims.email === 'string'
            ? { email: claims.email }
            : {}),
        },
        $addToSet: {
          saved: { $each: r.saved },
          interests: { $each: r.interests },
          follows: { $each: r.follows },
        },
      },
      { upsert: true },
    );
    await mergeFeedback(store.db, r, id);
    const oldCookie = (req.headers.cookie || '').match(/(?:^|;\s*)ns_reader=([\w-]{43})/)?.[1];
    if (oldCookie) await store.db.collection<any>('sessions').deleteOne({ _id: hash(oldCookie) });
    await issueSession(store.db, res, id);
    res.redirect('/');
  }
  @Post('auth/logout') async logout(@Req() req: Request, @Res() res: Response) {
    const token = (req.headers.cookie || '').match(/(?:^|;\s*)ns_reader=([\w-]{43})/)?.[1];
    if (token) await store.db.collection<any>('sessions').deleteOne({ _id: hash(token) });
    res.clearCookie('ns_reader', { path: '/' });
    res.json({ ok: true });
  }
  @Post('billing') async checkout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!billing()) throw new ServiceUnavailableException('Billing is not configured.');
    const r = await user(req, res);
    if (!r.identity) throw new UnauthorizedException();
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    if (r.premium && r.stripeCustomer) {
      return stripe.billingPortal.sessions.create({
        customer: r.stripeCustomer,
        return_url: process.env.PUBLIC_URL,
      });
    }
    const s = await stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: process.env.STRIPE_PRICE_ID!, quantity: 1 }],
      client_reference_id: r._id,
      subscription_data: { metadata: { reader: r._id } },
      success_url: process.env.PUBLIC_URL + '/#preferences',
      cancel_url: process.env.PUBLIC_URL + '/#preferences',
    });
    return { url: s.url };
  }
  @Post('billing/webhook') async webhook(@Req() req: Request & { rawBody?: Buffer }) {
    if (!billing()) throw new NotFoundException();
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        req.rawBody!,
        String(req.headers['stripe-signature']),
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
    } catch {
      throw new BadRequestException('Invalid signature');
    }
    if (
      [
        'customer.subscription.created',
        'customer.subscription.updated',
        'customer.subscription.deleted',
      ].includes(event.type)
    ) {
      const sub = event.data.object as Stripe.Subscription;
      const id = sub.metadata.reader;
      if (id) {
        await readers(store.db).updateOne(
          {
            _id: id,
            $or: [{ stripeUpdated: { $lte: event.created } }, { stripeUpdated: { $exists: false } }],
          },
          {
            $set: {
              premium: ['active', 'trialing'].includes(sub.status),
              stripeCustomer: String(sub.customer),
              stripeUpdated: event.created,
            },
          },
        );
      }
    }
    return { received: true };
  }
}
@Module({ controllers: [Api] })
class App {}
async function main() {
  store = await connectStore();
  await featuredSeed(store.db);
  news = new News(store.db, cache);
  const app = await NestFactory.create(App, { rawBody: true, logger: ['error', 'warn'] });
  const native = app.getHttpAdapter().getInstance();
  native.disable('x-powered-by');
  native.set('trust proxy', Number(process.env.PROXY_HOPS || 0));
  app.use((req: Request, res: Response, next: () => void) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'private, no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin) {
      const allowed = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).host : req.get('host');
      let origin = '';
      try {
        origin = new URL(req.headers.origin).host;
      } catch {}
      if (origin !== allowed) {
        res.status(403).json({ message: 'Origin mismatch.' });
        return;
      }
    }
    next();
  });
  app.use(express.static(join(process.cwd(), 'web', 'out'), { index: 'index.html', fallthrough: true }));
  if (lite) {
    // Release Mongo heartbeats after the last API request so both containers can sleep.
    let active = 0,
      last = Date.now(),
      connected = true,
      waking: Promise<void> | undefined;
    const idleMs = Number(process.env.DB_IDLE_MS) || 90000;
    setInterval(
      () => {
        if (connected && !active && !waking && !refreshing() && Date.now() - last >= idleMs) {
          connected = false;
          void store.client
            .close()
            .then(() => console.log('Idle database connection closed'))
            .catch(() => console.warn('Database close failed'));
        }
      },
      Math.min(15000, idleMs),
    ).unref();
    app.use('/api', async (_req: Request, res: Response, next: () => void) => {
      active++;
      res.once('close', () => {
        active--;
        last = Date.now();
      });
      if (!connected) {
        waking ??= openDatabase()
          .then((s) => {
            store = s;
            news = new News(s.db, cache);
            connected = true;
          })
          .finally(() => {
            waking = undefined;
          });
        try {
          await waking;
        } catch {
          res.status(503).json({ message: 'Database waking up. Please retry.' });
          return;
        }
      }
      next();
    });
  }
  await broker.subscribe('published');
  broker.on('message', (_ch: string, id: string) => {
    if (/^[a-z0-9-]+$/.test(id))
      for (const stream of streams) stream.write('event: article\ndata: ' + id + '\n\n');
  });
  await app.listen(Number(process.env.PORT || 3000), '::');
  console.log('ByteNews listening on ' + (process.env.PORT || 3000));
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
