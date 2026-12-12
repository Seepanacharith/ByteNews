export type Article = {
  _id: string;
  title: string;
  summary: string;
  source: string;
  url: string;
  published: string;
  topic: string;
  group: string;
  image?: string;
  sourceCount?: number;
  reportCount?: number;
  method: string;
  sources?: string[];
  timeline?: Article[];
  views: number;
  score?: number;
};
export type Reader = {
  saved: string[];
  feedback: Record<string, { value: 1 | -1; topic: string }>;
  interests: string[];
  history: string[];
  follows: string[];
  alerts: boolean;
  name: string;
  email: string;
  authenticated: boolean;
  premium: boolean;
  signIn: boolean;
  billing: boolean;
  pushKey: string;
  pushEnabled: boolean;
  emailAlerts: boolean;
};
export type Feed = {
  likes: Record<string, number>;
  featured: Article | null;
  stories: Article[];
  trending: Article[];
  groups: Article[];
  sources: number;
  updated: string | null;
};
export type Citation = {
  id: string;
  title: string;
  source: string;
  date: string;
  url: string;
  excerpt: string;
};
export const topics = ['World', 'Technology', 'Business', 'Climate', 'Science', 'Health', 'India'];
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  extra?: HeadersInit,
): Promise<T> {
  const r = await fetch('/api/' + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (!r.ok) {
    let message = 'Request failed. Please try again.';
    try {
      const data = await r.json();
      message = data.message || message;
    } catch {}
    throw new Error(message);
  }
  return r.json();
}
export const shortDate = (value: string) =>
  new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(value));
export const age = (value: string) => {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  return minutes < 1
    ? 'Just now'
    : minutes < 60
      ? minutes + 'm ago'
      : minutes < 1440
        ? Math.floor(minutes / 60) + 'h ago'
        : shortDate(value);
};
