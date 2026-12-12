import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Db } from 'mongodb';
import type { Cache } from './lite';
import { Article, Reader, readers, articles, toPublic, unique, similarity } from './storage';
import { infer } from './inference';
export function dayAge(date: string) {
  return Math.max(0, (Date.now() - Date.parse(date)) / 86400000);
}
const freshness = (a: Article) => Math.exp(-dayAge(a.published) / 2);
const newsOnly = {
  status: 'published' as const,
  url: { $not: /^https:\/\/www\.nasa\.gov\/aeronautics\/aeronautics-stem\// },
};
export class News {
  constructor(
    private db: Db,
    private cache: Cache,
  ) {}
  async snapshot(): Promise<Article[]> {
    const cached = await this.cache.get('feed:v1');
    if (cached) return JSON.parse(cached);
    const rows = await articles(this.db)
      .find(newsOnly, { projection: { vector: 0 } })
      .sort({ published: -1 })
      .limit(450)
      .toArray();
    await this.cache.set('feed:v1', JSON.stringify(rows), 'EX', 25);
    return rows;
  }
  async feed(reader: Reader, topic = '', sort = 'top', only = '') {
    const totals = await readers(this.db)
      .aggregate([
        { $match: { feedback: { $exists: true } } },
        { $project: { votes: { $objectToArray: '$feedback' } } },
        { $unwind: '$votes' },
        { $match: { 'votes.v.value': 1 } },
        { $group: { _id: '$votes.k', n: { $sum: 1 } } },
      ])
      .toArray();
    const likes = Object.fromEntries(totals.map((row) => [row._id, row.n]));
    const all = await this.snapshot(),
      recent = all.filter((a) => !a.featured),
      by = new Map<string, Article[]>();
    for (const a of recent) {
      const rows = by.get(a.group) || [];
      rows.push(a);
      by.set(a.group, rows);
    }
    const readTopics = new Set(all.filter((a) => reader.history.includes(a._id)).map((a) => a.topic));
    function rank(a: Article, n: number) {
      return (
        0.4 * (readTopics.has(a.topic) ? 0.65 : 0.2) +
        0.25 * freshness(a) +
        0.2 * Number(reader.interests.includes(a.topic)) +
        0.15 * Math.min(1, (Math.log1p(a.views) + n - 1) / 5)
      );
    }
    const groups = [...by].map(([id, items]) => {
      const a = items[0],
        sources = unique(items.map((i) => i.source));
      return {
        ...toPublic(a),
        sourceCount: sources.length,
        reportCount: items.length,
        sources,
        score: rank(a, sources.length),
        trend: freshness(a) * (1 + Math.log1p(a.views) + 0.8 * (sources.length - 1)),
        group: id,
      };
    });
    const trending = [...groups].sort((a, b) => b.trend - a.trend).slice(0, 5);
    const stories = groups
      .filter((a) => (!topic || a.topic === topic) && (!only || reader.follows.includes(a.group)))
      .sort((a, b) =>
        sort === 'latest'
          ? b.published.localeCompare(a.published)
          : b.score - a.score || b.published.localeCompare(a.published),
      );
    const featured = await articles(this.db).findOne({ featured: true, status: 'published' });
    const sources = await this.db.collection('sources').find({ state: 'ok' }).toArray();
    return {
      likes,
      featured: featured ? toPublic(featured) : null,
      stories,
      trending,
      groups: groups
        .filter((g) => g.reportCount > 1)
        .sort((a, b) => b.sourceCount - a.sourceCount || b.published.localeCompare(a.published)),
      sources: unique(sources.map((s) => s.name)).length,
      updated: sources.map((s) => s.checked).sort((a, b) => +new Date(b) - +new Date(a))[0] || null,
    };
  }
  async analytics() {
    const reports = await this.snapshot();
    const day = reports.filter((item) => dayAge(item.published) < 1);
    const topics = unique(day.map((item) => item.topic))
      .map((topic) => {
        const coverage = day.filter((item) => item.topic === topic);
        return {
          topic,
          stories: unique(coverage.map((item) => item.group)).length,
          views: coverage.reduce((sum, a) => sum + a.views, 0),
        };
      })
      .sort((a, b) => b.stories - a.stories);
    return {
      topics,
      reports: day.length,
      events: unique(day.map((item) => item.group)).length,
      publishers: unique(day.map((item) => item.source)).length,
      summaries: day.filter((item) => item.method === 'AI-selected source excerpts').length,
    };
  }
  async detail(id: string) {
    const a = await articles(this.db).findOne({ _id: id, status: 'published' });
    if (!a) throw new NotFoundException('Story unavailable');
    const timeline = await articles(this.db)
      .find({ group: a.group, status: 'published' })
      .sort({ published: 1 })
      .limit(30)
      .toArray();
    return {
      ...toPublic(a),
      timeline: timeline.map(toPublic),
      sources: unique(timeline.map((a) => a.source)),
    };
  }
  async retrieve(query: string, limit = 12) {
    const q = query.trim();
    if (q.length < 2 || q.length > 550)
      throw new BadRequestException('Enter a question between 2 and 550 characters.');
    const result = await infer<{ vectors: number[][] }>(this.cache, 'embed', { texts: [q] });
    const words =
      q
        .toLowerCase()
        .match(/[\p{L}\d]{3,}/gu)
        ?.filter(
          (w) =>
            ![
              'what',
              'which',
              'were',
              'have',
              'with',
              'about',
              'news',
              'show',
              'this',
              'the',
              'and',
              'happened',
              'latest',
              'there',
              'does',
              'from',
              'sources',
              'describe',
              'compare',
              'reporting',
              'different',
            ].includes(w),
        ) || [];
    const all = await articles(this.db)
      .find(newsOnly, { projection: result ? {} : { vector: 0 } })
      .sort({ published: -1 })
      .limit(650)
      .toArray();
    const general = !words.length && /latest|news|happened|reporting/i.test(q);
    const scored = all
      .map((a) => {
        const text = (a.title + ' ' + a.summary).toLowerCase();
        const lexical = words.length ? words.filter((w) => text.includes(w)).length / words.length : 0;
        const semantic = result ? similarity(result.vectors[0], a.vector) : 0;
        return {
          a,
          score: general ? freshness(a) : 0.73 * semantic + 0.23 * lexical + 0.04 * freshness(a),
          hit: general || lexical > 0.22 || semantic > 0.36,
        };
      })
      .filter((x) => x.hit)
      .sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => toPublic(x.a));
  }
  async research(question: string) {
    const found = await this.retrieve(question, 18);
    const main = found[0];
    const related = main
      ? await articles(this.db)
          .find({ group: main.group, status: 'published' })
          .sort({ published: -1 })
          .limit(30)
          .toArray()
      : [];
    const chosen: typeof found = [];
    const sources = new Set<string>();
    if (main) {
      chosen.push(main);
      sources.add(main.source);
    }
    for (const a of related) {
      if (!sources.has(a.source) && chosen.length < 3) {
        chosen.push(toPublic(a));
        sources.add(a.source);
      }
    }
    for (const a of found)
      if (!sources.has(a.source) && chosen.length < 3) {
        chosen.push(a);
        sources.add(a.source);
      }
    if (!chosen.length)
      return {
        answer:
          'The indexed coverage does not contain enough evidence to answer this question. Try a named event, organization, or location.',
        citations: [],
        note: 'No matching reporting found.',
      };
    const sameEvent = chosen.filter((a) => a.group === main.group);
    const numbers = (a: typeof main) =>
      Array.from(
        new Set(
          (a.title + ' ' + a.summary).match(
            /(?:[$£€])?\b\d+(?:[.,]\d+)*(?:%|\s(?:million|billion|trillion|percent))?/gi,
          ) || [],
        ),
      ).slice(0, 8);
    const figures = sameEvent
      .map((a) => ({ source: a.source, values: numbers(a) }))
      .filter((entry) => entry.values.length);
    const common =
      figures.length > 1
        ? figures[0].values.filter((value) => figures.every((entry) => entry.values.includes(value)))
        : [];
    const comparison = {
      sources: sameEvent.length,
      figures,
      common,
      context: chosen.filter((a) => a.group !== main.group).map((a) => a.source),
    };
    const evidence = chosen.map((a) => ({
      id: a._id,
      title: a.title,
      source: a.source,
      date: a.published,
      url: a.url,
      excerpt: a.summary,
    }));
    const answer = chosen
      .map(
        (a, i) =>
          (a.group === main.group ? '' : 'Related coverage from ') +
          a.source +
          ' — ' +
          (a.summary.match(/^.{20,}?[.!?](?:\s|$)/)?.[0]?.trim() || a.summary) +
          ' [' +
          (i + 1) +
          ']',
      )
      .join('\n\n');
    return {
      answer,
      comparison,
      citations: evidence,
      note:
        sameEvent.length === 1
          ? 'Only one publisher covers the leading event in these results. Independent corroboration is still needed.'
          : 'These excerpts reflect the indexed reporting at the dates shown. Matching accounts alone do not independently verify a claim.',
    };
  }
}
