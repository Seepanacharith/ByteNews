import { fetch, EnvHttpProxyAgent, Agent } from 'undici';
import type { Cache } from './lite';
import { hash } from './storage';

export const externalAgent = new EnvHttpProxyAgent();
const modelAgent = new Agent({
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 250,
  connectTimeout: 2500,
});
const cooldown = new Map<string, number>();

export async function infer<T>(cache: Cache, route: string, input: object): Promise<T | null> {
  if (process.env.BYTENEWS_MODE === 'free') return null;
  const endpoints = (process.env.MODEL_ENDPOINTS || 'http://127.0.0.1:7101')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const key = 'model:v1:' + hash(route + JSON.stringify(input));
  const cached = await cache.get(key);
  if (cached) return JSON.parse(cached);
  for (const root of endpoints) {
    const url = root.replace(/\/$/, '') + '/' + route;
    if ((cooldown.get(url) || 0) > Date.now()) continue;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        dispatcher: modelAgent,
        signal: AbortSignal.timeout(route === 'summarize' ? 60000 : 5000),
      });
      if (!response.ok) {
        const retry = Number(response.headers.get('retry-after'));
        cooldown.set(url, Date.now() + 1000 * (retry > 0 ? Math.min(retry, 3600) : 10));
        console.warn('Inference response', route, response.status);
        await response.body?.cancel();
        continue;
      }
      const result = (await response.json()) as T;
      await cache.set(key, JSON.stringify(result), 'EX', 86400 * 7);
      return result;
    } catch (e) {
      console.warn('Inference request failed', route, e instanceof Error ? e.name : 'network');
      cooldown.set(url, Date.now() + 5000);
    }
  }
  return null;
}
