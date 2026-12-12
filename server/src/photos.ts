import { fetch } from 'undici';
import { externalAgent } from './inference';

const publishers = new Set([
  'www.bbc.com',
  'www.bbc.co.uk',
  'www.theguardian.com',
  'www.npr.org',
  'www.nasa.gov',
  'www.sciencedaily.com',
  'indianexpress.com',
  'timesofindia.indiatimes.com',
]);

function photo(value: unknown, base: string) {
  if (typeof value !== 'string' || !value.trim()) return;
  try {
    const url = new URL(value.replace(/&amp;|&#38;/g, '&'), base);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 3000)
      return;
    if (
      /facebook-default|default-wide|tracking|pixel\.|\/logo|placeholder|default[-_](social|og|image)|favicon|og-default|opengraph-default|npr-rss-pixel|sciencedaily\.com\/images\/sciencedaily/i.test(
        url.href,
      )
    )
      return;
    return url.href;
  } catch {
    return;
  }
}

type Media = { '@_url'?: string; '@_type'?: string; '@_medium'?: string; '@_width'?: number };
export function feedPhoto(row: Record<string, unknown>, base: string) {
  const entries: Media[] = [];
  for (const key of ['media:content', 'media:thumbnail', 'enclosure']) {
    const field = row[key];
    if (!field) continue;
    for (const entry of Array.isArray(field) ? field : [field]) {
      if (entry['@_medium'] && entry['@_medium'] !== 'image') continue;
      if (entry['@_type'] && !String(entry['@_type']).startsWith('image/')) continue;
      if (key === 'enclosure' && !entry['@_type'] && !/\.(jpg|jpeg|webp|png)\b/i.test(entry['@_url']))
        continue;
      entries.push(entry);
    }
  }
  entries.sort((a, b) => Number(b['@_width'] || 0) - Number(a['@_width'] || 0));
  for (const entry of entries) {
    const src = photo(entry['@_url'], base);
    if (src) return src;
  }
  const markup = String(row['content:encoded'] || row.description || '');
  for (const match of markup.matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["']/gi)) {
    const src = photo(match[1], base);
    if (src) return src;
  }
}

export async function metadata(href: string, description = false) {
  let url = new URL(href);
  for (let redirect = 0; redirect <= 2; redirect++) {
    if (
      !publishers.has(url.hostname) ||
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password
    )
      return;
    const response = await fetch(url, {
      dispatcher: externalAgent,
      redirect: 'manual',
      signal: AbortSignal.timeout(7500),
      headers: { 'user-agent': 'ByteNewsReader/2.0 (article metadata)', accept: 'text/html' },
    });
    const target = response.headers.get('location');
    if (target && response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      url = new URL(target, url);
      continue;
    }
    if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/html')) {
      await response.body?.cancel();
      return;
    }
    let head = '';
    const decoder = new TextDecoder();
    for await (const bytes of response.body) {
      head += decoder.decode(bytes, { stream: true });
      if (head.length > 350000 || /<\/head>/i.test(head)) break;
    }
    let fallback: string | undefined;
    for (const [tag] of head.matchAll(/<meta\s[^>]+>/gi)) {
      if (description) {
        if (!/\b(?:name|property)\s*=\s*["'](?:og:)?description["']/i.test(tag)) continue;
        const text = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/is)?.[2];
        if (text && text.trim().length >= 22) {
          if (/og:description/i.test(tag)) return text;
          fallback = text;
        }
        continue;
      }
      if (
        !/\b(?:name|property)\s*=\s*["'](?:og:image(?::secure_url|:url)?|twitter:image(?::src)?)["']/i.test(
          tag,
        )
      )
        continue;
      const value = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/is)?.[2];
      const src = photo(value, url.href);
      if (src) return src;
    }
    return fallback;
  }
}
