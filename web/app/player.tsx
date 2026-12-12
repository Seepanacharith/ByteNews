'use client';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Languages, LoaderCircle, Play, Pause, ThumbsDown, ThumbsUp, Share2 } from 'lucide-react';
import { api, Article, Reader } from './types';

export const ReaderActions = createContext<{
  vote: (article: Article, value: number) => Promise<void>;
  counts: Record<string, number>;
  notify: (message: string) => void;
}>({ vote: async () => {}, counts: {}, notify: () => {} });

export function Reactions({ a, r }: { a: Article; r: Reader }) {
  const { vote, counts, notify } = useContext(ReaderActions);
  const [busy, setBusy] = useState(false);
  const selected = r.feedback?.[a._id]?.value;
  async function rate(value: number) {
    setBusy(true);
    try {
      await vote(a, selected === value ? 0 : value);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function share() {
    const url = location.origin + location.pathname + '#story/' + a._id;
    try {
      if (navigator.share) await navigator.share({ title: a.title, url });
      else {
        await navigator.clipboard.writeText(url);
        notify('Story link copied.');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') window.prompt('Copy this story link', url);
    }
  }
  return (
    <div className="reaction-box">
      <div className="votes">
        <button
          disabled={busy}
          aria-label="Like story"
          title="Show more like this"
          aria-pressed={selected === 1}
          onClick={() => rate(1)}
        >
          <ThumbsUp size={19} />
          {counts[a._id] || 0}
        </button>
        <button
          disabled={busy}
          aria-label="Dislike story"
          title="Show fewer like this"
          aria-pressed={selected === -1}
          onClick={() => rate(-1)}
        >
          <ThumbsDown size={19} />
        </button>
      </div>
      <button className="icon-button" onClick={share} title="Share story" aria-label="Share story">
        <Share2 size={18} />
      </button>
    </div>
  );
}

const languages = {
  en: 'English',
  hi: 'Hindi',
  te: 'Telugu',
  ta: 'Tamil',
  bn: 'Bengali',
  mr: 'Marathi',
};
let current: HTMLAudioElement | null = null;

export function useNarration(a: Article | null) {
  const [lang, setLang] = useState('en');
  const [text, setText] = useState<{ title: string; summary: string } | null>(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false),
    [waiting, setWaiting] = useState(false);
  const [progress, setProgress] = useState(0);
  const ref = useRef<HTMLAudioElement>(null);
  const path = a ? 'stories/' + a._id : '';
  const translating = lang !== 'en' && !text;
  useEffect(() => {
    let active = true;
    const player = ref.current;
    if (lang !== 'en' && path) {
      api<{ title: string; summary: string }>(path + '/translation?lang=' + lang)
        .then((result) => {
          if (active) setText(result);
        })
        .catch((e) => {
          if (active) {
            setLang('en');
            setError(e.message);
          }
        });
    }
    return () => {
      active = false;
      player?.pause();
      if (current === player) current = null;
    };
  }, [lang, path]);
  function play() {
    const player = ref.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    if (current !== player) current?.pause();
    current = player;
    setError('');
    setWaiting(true);
    if (!player.src) player.src = '/api/' + path + '/audio?lang=' + lang;
    player.play().catch((e) => {
      if (e.name !== 'AbortError' && player === ref.current) {
        setWaiting(false);
        setError('Audio unavailable. Please retry.');
        player.removeAttribute('src');
      }
    });
  }
  const controls = (
    <div className="narration">
      <div className="listen">
        <audio
          key={lang + path}
          ref={ref}
          preload="none"
          onPlaying={() => {
            setPlaying(true);
            setWaiting(false);
          }}
          onPause={() => {
            setPlaying(false);
            setWaiting(false);
          }}
          onTimeUpdate={(event) => {
            const el = event.currentTarget;
            if (el.duration) setProgress((el.currentTime / el.duration) * 100);
          }}
          onEnded={() => setProgress(0)}
        />
        <button
          type="button"
          className="play"
          aria-label={playing ? 'Pause narration' : 'Play narration'}
          disabled={translating || waiting}
          onClick={play}
        >
          {waiting || translating ? (
            <LoaderCircle className="spin" size={16} />
          ) : playing ? (
            <Pause size={15} fill="currentColor" />
          ) : (
            <Play size={15} fill="currentColor" />
          )}
        </button>
        <input
          type="range"
          min="0"
          max="100"
          step="0.1"
          value={progress}
          aria-label="Narration position"
          disabled={!ref.current?.duration}
          onChange={(e) => {
            const el = ref.current;
            if (el && el.duration) el.currentTime = (el.duration * Number(e.target.value)) / 100;
          }}
        />
      </div>
      <label title="Translate and listen">
        <Languages size={17} />
        <select
          aria-label="Translate and listen"
          value={lang}
          onChange={(e) => {
            setText(null);
            setLang(e.target.value);
            setError('');
            setProgress(0);
            setPlaying(false);
            setWaiting(false);
          }}
        >
          {Object.entries(languages).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {error && <small role="alert">{error}</small>}
    </div>
  );
  return {
    controls,
    lang: text ? lang : 'en',
    title: text?.title || a?.title,
    summary: text?.summary || a?.summary,
  };
}
