import { feedPhoto } from './photos';
import { Topic, safeHttp, hash } from './storage';
import { fetch } from 'undici';
import { XMLParser } from 'fast-xml-parser';
import { externalAgent } from './inference';
export type Feed = { source: string; topic: Topic; url: string };
export type Incoming = {
  id: string;
  title: string;
  text: string;
  image?: string;
  source: string;
  topic: Topic;
  published: string;
  url: string;
};
export const feeds: Feed[] = [
  { source: 'The Indian Express', topic: 'India', url: 'https://indianexpress.com/section/india/feed/' },
  {
    source: 'The Times of India',
    topic: 'India',
    url: 'https://timesofindia.indiatimes.com/rssfeeds/-2128936835.cms',
  },
  { source: 'BBC News', topic: 'India', url: 'https://feeds.bbci.co.uk/news/world/asia/india/rss.xml' },
  { source: 'BBC News', topic: 'World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { source: 'BBC News', topic: 'Technology', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml' },
  { source: 'BBC News', topic: 'Business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml' },
  { source: 'The Guardian', topic: 'Climate', url: 'https://www.theguardian.com/environment/rss' },
  { source: 'NPR', topic: 'World', url: 'https://feeds.npr.org/1001/rss.xml' },
  { source: 'NASA', topic: 'Science', url: 'https://www.nasa.gov/feed/' },
  { source: 'ScienceDaily', topic: 'Science', url: 'https://www.sciencedaily.com/rss/top/science.xml' },
  { source: 'The Guardian', topic: 'World', url: 'https://www.theguardian.com/world/rss' },
  { source: 'BBC News', topic: 'Health', url: 'https://feeds.bbci.co.uk/news/health/rss.xml' },
];
export function clean(value: unknown) {
  return String(value || '')
    .replace(/([a-z0-9])<\/p>\s*<p\b[^>]*>/gi, '$1. ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/\s*Continue reading\.?.*$/i, '')
    .trim();
}
export async function collect(feed: Feed): Promise<Incoming[]> {
  const response = await fetch(feed.url, {
    dispatcher: externalAgent,
    headers: { 'user-agent': 'ByteNewsReader/2.0 (RSS news reader)' },
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) throw new Error('Feed HTTP ' + response.status);
  const decoder = new TextDecoder();
  let xml = '';
  for await (const bytes of response.body!) {
    xml += decoder.decode(bytes, { stream: true });
    if (xml.length > 4000000) throw new Error('Feed size limit');
  }
  xml += decoder.decode();
  const data = new XMLParser({
    ignoreAttributes: false,
    processEntities: true,
    htmlEntities: true,
  }).parse(xml);
  const rows = data?.rss?.channel?.item || [];
  return (Array.isArray(rows) ? rows : [rows]).slice(0, 14).flatMap((row: any) => {
    const title = clean(row.title).slice(0, 300),
      href = safeHttp(row.link),
      date = new Date(row.pubDate);
    if (!href || !title || !Number.isFinite(+date) || +date > Date.now() + 600000) return [];
    const url = new URL(href);
    if (feed.source === 'NASA' && url.pathname.includes('/aeronautics-stem/')) return [];
    url.hash = '';
    for (const k of [...url.searchParams.keys()])
      if (k.startsWith('utm_') || ['at_medium', 'at_campaign', 'CMP'].includes(k))
        url.searchParams.delete(k);
    const text = clean(row.description).slice(0, 2300);
    if (!text && feed.topic !== 'India') return [];
    return [
      {
        id: hash(url.href).slice(0, 24),
        title,
        text,
        url: url.href,
        image: feedPhoto(row, url.href),
        published: date.toISOString(),
        topic: feed.topic,
        source: feed.source,
      },
    ];
  });
}
