import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { fetch } from 'undici';
import type { Cache } from './lite';
import { Article, hash } from './storage';
import { externalAgent } from './inference';

const languages = ['en', 'te', 'hi', 'ta', 'bn', 'mr'];
type Script = { title: string; summary: string };
const requests = new Map<string, Promise<Script>>();

async function getJSON(url: string) {
  const response = await fetch(url, { dispatcher: externalAgent, signal: AbortSignal.timeout(7000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Translation provider unavailable');
  }
  return (await response.json()) as any;
}

async function translate(text: string, lang: string): Promise<string> {
  try {
    const data = await getJSON(
      'https://translate.googleapis.com/translate_a/single?' +
        new URLSearchParams({ client: 'gtx', sl: 'en', tl: lang, dt: 't', q: text }),
    );
    const value = data[0]
      .map((item: unknown[]) => item[0])
      .join('')
      .trim();
    if (value) return value;
  } catch {}
  const pieces: string[] = [];
  for (const word of text.split(/\s+/)) {
    if (!pieces.length || Buffer.byteLength(pieces.at(-1) + ' ' + word) > 490) pieces.push(word);
    else pieces[pieces.length - 1] += ' ' + word;
  }
  const output: string[] = [];
  for (const piece of pieces) {
    const data = await getJSON(
      'https://api.mymemory.translated.net/get?' +
        new URLSearchParams({ langpair: 'en|' + lang, q: piece }),
    );
    if (Number(data.responseStatus) !== 200 || !data.responseData?.translatedText)
      throw new Error('Translation unavailable');
    output.push(data.responseData.translatedText);
  }
  return output.join(' ');
}

export async function translated(cache: Cache, a: Article, lang: string) {
  if (!languages.includes(lang)) throw new BadRequestException('Unsupported language.');
  const { title, summary } = a;
  if (lang === 'en') return { title, summary };
  // Only published story text leaves the service. No reader information is sent.
  const key = 'translation:v1:' + lang + ':' + hash(title + '\n' + summary);
  const hit = await cache.get(key);
  if (hit) return JSON.parse(hit) as Script;
  const pending = requests.get(key);
  if (pending) return pending;
  const task = Promise.all([translate(title, lang), translate(summary, lang)])
    .then(async ([title, summary]) => {
      const result = { title, summary };
      await cache.set(key, JSON.stringify(result), 'EX', 604800);
      return result;
    })
    .catch(() => {
      throw new ServiceUnavailableException(
        'Translation is unavailable. Try another language or English.',
      );
    })
    .finally(() => requests.delete(key));
  requests.set(key, task);
  return task;
}
let active = 0;
export async function audio(script: Script, lang: string) {
  if (!languages.includes(lang)) throw new BadRequestException();
  if (active >= 5) throw new ServiceUnavailableException('All voices are busy. Try again shortly.');
  active++;
  try {
    const wav = await new Promise<Buffer>((resolve, reject) => {
      const child = execFile(
        'espeak-ng',
        ['--stdout', '--stdin', '-v', lang, '-s', '150'],
        { timeout: 12000, encoding: 'buffer', maxBuffer: 18 * 1024 * 1024 },
        (error, out) => {
          if (error || out.length <= 44)
            return reject(new ServiceUnavailableException('Audio is unavailable.'));
          resolve(out);
        },
      );
      child.stdin?.on('error', reject);
      child.stdin?.end((script.title + '.\n' + script.summary).slice(0, 5000));
    });
    // Streaming WAV output uses placeholder sizes. Supply exact lengths for seeking.
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.writeUInt32LE(wav.length - 44, 40);
    return wav;
  } finally {
    active--;
  }
}
