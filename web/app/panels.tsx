'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUp,
  AudioLines,
  Bell,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  Clock3,
  ExternalLink,
  FileText,
  Globe2,
  Layers3,
  Library,
  Link2,
  LoaderCircle,
  Network,
  Radio,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api, age, shortDate, topics, Article, Reader, Citation } from './types';
import { Comparison, DeskMetrics, ComparisonData, Metrics } from './evidence';
import { Passkeys } from './passkeys';
import { Reactions, useNarration } from './player';
import { SectionTitle, StoryCard } from './newsroom';
const err = (e: unknown) => (e instanceof Error ? e.message : 'Please try again.');
export function Dialog({ children, close }: { children: React.ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      d?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-label="Story briefing"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const b = e.currentTarget.getBoundingClientRect();
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
            close();
        }
      }}
    >
      {children}
    </dialog>
  );
}
export function StoryDetail({
  id,
  reader,
  toggle,
  follow,
  close,
}: {
  id: string;
  reader: Reader;
  toggle: (a: Article) => void;
  follow: (a: Article) => void;
  close: () => void;
}) {
  const [a, setA] = useState<Article | null>(null),
    [error, setError] = useState('');
  const narration = useNarration(a);
  useEffect(() => {
    let active = true;
    api<Article>('stories/' + encodeURIComponent(id))
      .then((a) => {
        if (active) {
          setA(a);
          void api('stories/' + encodeURIComponent(id) + '/read', 'POST').catch(() => {});
        }
      })
      .catch((e) => {
        if (active) setError(err(e));
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <>
      <div className="dialog-bar">
        <div>
          <BookOpen size={17} /> Story briefing
        </div>
        <button className="round" aria-label="Close story" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!a && !error ? (
        <p className="loader">Loading story…</p>
      ) : (
        a && (
          <div className="detail">
            <div className={'topic ' + a.topic.toLowerCase()}>{a.topic}</div>
            <h1 lang={narration.lang}>{narration.title}</h1>
            <p className="source-line">
              {a.source}
              <i />
              {shortDate(a.published)}
            </p>
            {a.image && (
              <img
                className="detail-image"
                src={a.image}
                alt={'Story image from ' + a.source}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.hidden = true;
                }}
              />
            )}
            <div className="brief-box">
              <h2>
                <FileText size={18} />
                {a.method}
              </h2>
              <p lang={narration.lang}>{narration.summary}</p>
              <div className="detail-audio">
                {narration.controls}
                <Reactions a={a} r={reader} />
              </div>
            </div>
            <div className="detail-actions">
              <a href={a.url} target="_blank" rel="noopener noreferrer" className="solid">
                Read at {a.source}
                <ExternalLink size={15} />
              </a>
              <button className="outline" onClick={() => toggle(a)}>
                <Bookmark size={16} />
                {reader.saved.includes(a._id) ? 'Saved' : 'Save story'}
              </button>
              <button className="outline" onClick={() => follow(a)}>
                {reader.follows.includes(a.group) ? <Check size={16} /> : <Radio size={16} />}{' '}
                {reader.follows.includes(a.group) ? 'Following' : 'Follow storyline'}
              </button>
            </div>
            <section className="timeline">
              <h2>Reporting timeline</h2>
              <p className="muted">
                {a.timeline?.length} {a.timeline?.length === 1 ? 'report' : 'reports'} from{' '}
                {a.sources?.length} {a.sources?.length === 1 ? 'publisher' : 'publishers'}.
              </p>
              <ol>
                {a.timeline?.map((row) => (
                  <li key={row._id}>
                    <time>
                      {shortDate(row.published)} ·{' '}
                      {new Date(row.published).toLocaleTimeString('en-GB', {
                        hour: '2-digit',
                        minute: '2-digit',
                        timeZone: 'UTC',
                      })}{' '}
                      UTC
                    </time>
                    <h3>
                      <a href={row.url} target="_blank" rel="noreferrer">
                        {row.title} <ExternalLink size={13} />
                      </a>
                    </h3>
                    <span>{row.source}</span>
                    {(a.timeline?.length || 0) > 1 && <p>{row.summary}</p>}
                  </li>
                ))}
              </ol>
            </section>
            <a
              className="text-link"
              href="#research"
              onClick={() =>
                sessionStorage.setItem('news-question', 'How do publishers describe “' + a.title + '”?')
              }
            >
              <AudioLines size={16} /> Research related coverage
            </a>
          </div>
        )
      )}
    </>
  );
}
export function SearchDesk({ reader, toggle }: { reader: Reader; toggle: (a: Article) => void }) {
  const [q, setQ] = useState(''),
    [results, setResults] = useState<Article[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [searched, setSearched] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setError('');
    try {
      setResults(await api<Article[]>('search?q=' + encodeURIComponent(q)));
      setSearched(q);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <SectionTitle
        icon={<Search />}
        title="Search coverage"
        subtitle="Find reporting by subject, event, publisher language, or a phrase from a headline."
      />
      <form className="search-form" onSubmit={search}>
        <Search size={22} />
        <input
          ref={input}
          aria-label="Search reporting"
          minLength={2}
          maxLength={550}
          placeholder="Search a topic or event"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="solid" disabled={busy || q.trim().length < 2}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {searched && (
        <>
          <p className="result-count">
            {results.length} {results.length === 1 ? 'match' : 'matches'} for “{searched}”
          </p>
          {results.length ? (
            <div className="cards">
              {results.map((a) => (
                <StoryCard key={a._id} a={a} r={reader} toggle={toggle} />
              ))}
            </div>
          ) : (
            <p className="muted">Try another subject, publisher phrase, or place.</p>
          )}
        </>
      )}
    </>
  );
}
export function Research({ examples }: { examples: Article[] }) {
  const [question, setQuestion] = useState(''),
    [answer, setAnswer] = useState<{
      answer: string;
      citations: Citation[];
      note: string;
      comparison?: ComparisonData;
    } | null>(null),
    [asked, setAsked] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const initial = sessionStorage.getItem('news-question');
    if (initial) {
      setQuestion(initial);
      sessionStorage.removeItem('news-question');
    }
  }, []);
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 2) return;
    setBusy(true);
    setError('');
    try {
      const a = await api<NonNullable<typeof answer>>('research', 'POST', { question: q });
      setAnswer(a);
      setAsked(q);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <SectionTitle
        icon={<AudioLines />}
        title="Research desk"
        subtitle="Ask a question across the news index and trace each answer back to its source."
      />
      <div className="research-grid">
        <div>
          <form className="ask-box" onSubmit={ask}>
            <label htmlFor="ask">What would you like to investigate?</label>
            <textarea
              id="ask"
              ref={input}
              value={question}
              maxLength={550}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="How are publishers covering a developing story?"
              rows={4}
            />
            <div>
              <small>Source-grounded research</small>
              <button className="solid" disabled={busy || question.trim().length < 2}>
                {busy ? <LoaderCircle className="spin" size={16} /> : <AudioLines size={17} />}{' '}
                {busy ? 'Researching…' : 'Ask ByteNews'}
              </button>
            </div>
          </form>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {answer && (
            <article className="answer">
              <span className="topic">Research brief</span>
              <h2>{asked}</h2>
              {answer.answer.split('\n\n').map((p, i) => (
                <p key={i}>
                  {p.replace(/\s*\[\d+\]$/, '')}{' '}
                  {answer.citations[i] && (
                    <a
                      className="citation"
                      href={answer.citations[i].url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      [{i + 1}]
                    </a>
                  )}
                </p>
              ))}
              {answer.comparison && <Comparison data={answer.comparison} />}
              <p className="evidence-note">
                <ShieldCheck size={18} />
                {answer.note}
              </p>
              {!!answer.citations.length && (
                <>
                  <h3>Source material</h3>
                  <ol className="citations">
                    {answer.citations.map((c) => (
                      <li key={c.id}>
                        <a href={c.url} target="_blank" rel="noreferrer">
                          {c.title} <ExternalLink size={14} />
                        </a>
                        <small>
                          {c.source} · {shortDate(c.date)}
                        </small>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </article>
          )}
        </div>
        <aside className="prompts">
          <h2>From the briefing</h2>
          <p>Start a question with one of today’s headlines.</p>
          {examples.slice(0, 3).map((a) => (
            <button
              key={a._id}
              onClick={() => {
                setQuestion('What do sources report about “' + a.title + '”?');
                input.current?.focus();
              }}
            >
              <span className={'topic ' + a.topic.toLowerCase()}>{a.topic}</span>
              {a.title}
            </button>
          ))}
        </aside>
      </div>
    </>
  );
}
export function Preferences({
  reader,
  change,
  notify,
}: {
  reader: Reader;
  change: (r: Reader) => void;
  notify: (s: string) => void;
}) {
  const [interests, setInterests] = useState(reader.interests),
    [alerts, setAlerts] = useState(reader.alerts),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function save() {
    setBusy(true);
    setError('');
    try {
      change(await api<Reader>('preferences', 'PUT', { interests, alerts }));
      notify('Preferences saved.');
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  async function push() {
    setError('');
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window))
        throw new Error('This browser does not support push notifications.');
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      if (reader.pushEnabled) {
        const s = await reg.pushManager.getSubscription();
        await s?.unsubscribe();
        await api('push', 'PUT', { subscription: null });
      } else {
        if ((await Notification.requestPermission()) !== 'granted')
          throw new Error('Allow notifications in your browser settings to receive push alerts.');
        const key = Uint8Array.from(atob(reader.pushKey.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
          c.charCodeAt(0),
        );
        const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        await api('push', 'PUT', { subscription: s.toJSON() });
      }
      change(await api<Reader>('me'));
    } catch (e) {
      setError(err(e));
    }
  }
  return (
    <>
      <SectionTitle
        icon={<Settings2 />}
        title="Reader preferences"
        subtitle="Choose the topics and developing stories you want to keep up with."
      />
      <div className="settings-panel">
        <h2>Your topics</h2>
        <p>These interests help rank your briefing.</p>
        <div className="filters">
          {topics.map((t) => (
            <button
              key={t}
              aria-pressed={interests.includes(t)}
              className={'chip ' + (interests.includes(t) ? 'current' : '')}
              onClick={() => setInterests((v) => (v.includes(t) ? v.filter((x) => x !== t) : [...v, t]))}
            >
              {interests.includes(t) && <Check size={14} />} {t}
            </button>
          ))}
        </div>
        <hr />
        <h2>News alerts</h2>
        <label className="check-row">
          <input type="checkbox" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} />
          <span>Notify me about my topics and followed storylines while the briefing is open.</span>
        </label>
        {reader.emailAlerts && <p>Alerts also go to {reader.email}.</p>}
        {reader.pushKey && (
          <button className="outline" onClick={push}>
            <Bell size={15} />
            {reader.pushEnabled ? 'Turn off browser push' : 'Enable browser push'}
          </button>
        )}
        <div className="settings-action">
          <button className="solid" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save preferences'}
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        <hr />
        <h2>Reading profile</h2>
        <p>
          {reader.authenticated
            ? 'Signed in as ' + (reader.email || reader.name) + '.'
            : 'Your library and preferences are linked to this browser’s secure reading session.'}
        </p>
        {!reader.authenticated && <Passkeys />}
        {reader.authenticated ? (
          <button
            className="outline"
            onClick={() =>
              api('auth/logout', 'POST')
                .then(() => window.location.reload())
                .catch((e) => setError(err(e)))
            }
          >
            Sign out
          </button>
        ) : (
          reader.signIn && (
            <a href="/api/auth/login" className="outline">
              Sign in with your provider
            </a>
          )
        )}
        {reader.billing && reader.authenticated && (
          <div>
            <h3>ByteNews Plus</h3>
            <p>Plus includes up to 100 research questions per hour.</p>
            <button
              className="outline"
              onClick={() =>
                api<{ url: string }>('billing', 'POST')
                  .then((s) => window.location.assign(s.url))
                  .catch((e) => setError(err(e)))
              }
            >
              {reader.premium ? 'Manage subscription' : 'View subscription options'}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
export function Sources() {
  const [rows, setRows] = useState<
      { _id: string; name: string; topic: string; checked: string; count: number; state: string }[]
    >([]),
    [error, setError] = useState('');
  useEffect(() => {
    api<typeof rows>('sources')
      .then(setRows)
      .catch((e) => setError(err(e)));
  }, []);
  return (
    <>
      <SectionTitle
        icon={<Globe2 />}
        title="News sources"
        subtitle="Publisher feeds checked by the news desk. Times are shown in UTC."
      />
      {error && <p className="error">{error}</p>}
      <div className="source-table">
        {rows.map((a) => (
          <article key={a._id}>
            <div>
              <a href={a._id} target="_blank" rel="noreferrer">
                {a.name} <ExternalLink size={13} />
              </a>
              <small>{a.topic}</small>
            </div>
            <span>
              {a.state === 'ok' ? 'Checked' : 'Retrying'}{' '}
              {new Date(a.checked).toLocaleTimeString('en-GB', { timeZone: 'UTC' })}
            </span>
          </article>
        ))}
      </div>
    </>
  );
}
type Dashboard = {
  analytics: Metrics;
  review: (Article & { reason: string })[];
  queues: Record<string, string | number>[];
  dead: number;
  audit: { _id: string; title: string; status: string; time: string }[];
};
export function Admin() {
  const [token, setToken] = useState(''),
    [board, setBoard] = useState<Dashboard | null>(null),
    [error, setError] = useState('');
  async function load() {
    try {
      setBoard(await api<Dashboard>('admin', 'GET', undefined, { Authorization: 'Bearer ' + token }));
      setError('');
    } catch (e) {
      setError(err(e));
    }
  }
  async function review(id: string, status: string) {
    try {
      await api('admin/' + id, 'POST', { status }, { Authorization: 'Bearer ' + token });
      await load();
    } catch (e) {
      setError(err(e));
    }
  }
  return (
    <>
      <SectionTitle
        icon={<ShieldCheck />}
        title="Editorial review"
        subtitle="Review uncertain reports and inspect the ingestion queues."
      />
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <input
          type="password"
          aria-label="Editorial access token"
          placeholder="Editorial access token"
          value={token}
          onChange={(e) => {
            setToken(e.target.value);
            setBoard(null);
          }}
        />
        <button className="solid">Open desk</button>
      </form>
      {error && <p className="error">{error}</p>}
      {board && (
        <div className="settings-panel">
          <DeskMetrics data={board.analytics} />
          <h2>Processing queues</h2>
          {board.queues.map((q) => (
            <p key={q.name}>
              {q.name} · {q.active} active · {+q.waiting + +q.prioritized} waiting · {q.failed} failed ·{' '}
              {q.completed} completed
            </p>
          ))}
          <p>{board.dead} dead-letter jobs</p>
          <hr />
          <h2>Awaiting review</h2>
          {board.review.length ? (
            board.review.map((a) => (
              <section key={a._id}>
                <h3>
                  <a href={a.url} target="_blank" rel="noreferrer">
                    {a.title}
                  </a>
                </h3>
                <p>
                  {a.reason} · {a.source}
                </p>
                <p>{a.summary}</p>
                <div className="detail-actions">
                  <button className="solid" onClick={() => review(a._id, 'published')}>
                    Publish
                  </button>
                  <button className="outline" onClick={() => review(a._id, 'hidden')}>
                    Withhold
                  </button>
                </div>
              </section>
            ))
          ) : (
            <p>The queue is clear.</p>
          )}
          <hr />
          <h2>Recent decisions</h2>
          {board.audit.map((a) => (
            <p key={a._id}>
              {a.status} · {a.title} · {shortDate(a.time)}
            </p>
          ))}
        </div>
      )}
    </>
  );
}
