'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  Bookmark,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Compass,
  ExternalLink,
  Globe2,
  Layers3,
  Library,
  LoaderCircle,
  Menu,
  Network,
  Newspaper,
  Radio,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { api, age, shortDate, topics, Article, Reader, Feed } from './types';
import { Research, Preferences, Admin, StoryDetail, SearchDesk, Sources, Dialog } from './panels';

import { ReaderActions, Reactions, useNarration } from './player';
const sections = [
  ['briefing', 'Briefing'],
  ['for-you', 'For You'],
  ['india', 'India'],
  ['storylines', 'Storylines'],
  ['research', 'Research desk'],
  ['library', 'Library'],
];
function route() {
  return typeof window === 'undefined' ? 'briefing' : window.location.hash.slice(1) || 'briefing';
}
function topicName(t: string) {
  return 'topic ' + t.toLowerCase();
}
export function GlobeMark() {
  return (
    <svg className="globe-mark" aria-hidden="true" viewBox="0 0 42 42">
      <g fill="none" stroke="currentColor" strokeWidth="2" transform="rotate(-24 21 21)">
        <circle cx="21" cy="21" r="17.5" />
        <ellipse cx="21" cy="21" rx="8" ry="17.5" />
        <path d="M3.5 21h35M6.5 11.5q14.5 6.5 29 0M6.5 30.5q14.5-6.5 29 0" />
      </g>
    </svg>
  );
}
function Save({ a, r, toggle }: { a: Article; r: Reader; toggle: (a: Article) => void }) {
  const on = r.saved.includes(a._id);
  return (
    <button
      className={'icon-button save' + (on ? ' active' : '')}
      aria-label={(on ? 'Remove saved story: ' : 'Save story: ') + a.title}
      title={on ? 'Remove from library' : 'Save to library'}
      aria-pressed={on}
      onClick={() => toggle(a)}
    >
      <Bookmark fill={on ? 'currentColor' : 'none'} size={18} />
    </button>
  );
}
function Hero({ a, r, toggle }: { a: Article; r: Reader; toggle: (a: Article) => void }) {
  return (
    <article className="hero">
      <img
        className="hero-img"
        src={a.image}
        alt="Earth setting behind the cratered lunar horizon, photographed by the Artemis II crew"
      />
      <div className="shade" />
      <div className="hero-top">
        <span className="feature-label">
          <CircleDot size={14} /> In focus
        </span>
        <Save a={a} r={r} toggle={toggle} />
      </div>
      <div className="hero-copy">
        <span className="hero-topic">
          {a.topic} <i /> Space exploration
        </span>
        <h2>
          <a href={'#story/' + a._id}>{a.title}</a>
        </h2>
        <p>Inside the Artemis II crew’s view of our planet during the lunar flyby.</p>
        <div className="hero-credit">
          <span className="source-dot">N</span> {a.source}
          <i />
          {shortDate(a.published)}
        </div>
      </div>
    </article>
  );
}
function Trending({ rows }: { rows: Article[] }) {
  return (
    <aside className="trending">
      <div className="trend-header">
        <span className="trend-icon">
          <TrendingUp size={21} />
        </span>
        <h2>Trending now</h2>
      </div>
      <ol>
        {rows.slice(0, 4).map((a, i) => (
          <li key={a._id}>
            <span className="rank">{String(i + 1).padStart(2, '0')}</span>
            <div>
              <span className={topicName(a.topic)}>{a.topic}</span>
              <h3>
                <a href={'#story/' + a._id}>{a.title}</a>
              </h3>
            </div>
          </li>
        ))}
      </ol>
      {!rows.length && <p className="muted">The first reports are being indexed.</p>}
      <a href="#storylines" className="trend-link">
        <Network size={16} /> Explore storylines
      </a>
    </aside>
  );
}
export function StoryCard({
  a,
  r,
  toggle,
  trending = false,
}: {
  a: Article;
  r: Reader;
  toggle: (a: Article) => void;
  trending?: boolean;
}) {
  const narration = useNarration(a);
  const [broken, setBroken] = useState('');
  const href = '#story/' + a._id;
  const minutes = Math.max(1, Math.ceil(a.summary.split(/\s+/).length / 200));
  return (
    <article className="story-card digest" data-topic={a.topic}>
      <div className="digest-main">
        <div className="digest-copy">
          <div className="source-line">
            {a.source}
            <i />
            {age(a.published)}
            {(a.sourceCount || 0) > 1 && (
              <span className="count">
                <Layers3 size={13} />
                {a.sourceCount} sources
              </span>
            )}
          </div>
          <h3 lang={narration.lang}>
            <a href={href}>{narration.title}</a>
          </h3>
          <p lang={narration.lang}>{narration.summary}</p>
        </div>
        {a.image && broken !== a.image && (
          <a className="digest-photo" href={href} tabIndex={-1} aria-hidden="true">
            <img
              src={a.image}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setBroken(a.image!)}
            />
            <span>{minutes} min read</span>
          </a>
        )}
      </div>
      <div className="digest-tools">
        <span className="topic-tag">{trending ? 'Trending' : a.topic}</span>
        <a href={href} className="more-link">
          Show More
        </a>
        {narration.controls}
        <a href={a.url} className="original" target="_blank" rel="noopener noreferrer">
          <ExternalLink size={16} />
          Full Article
        </a>
        <Reactions a={a} r={r} />
        <Save a={a} r={r} toggle={toggle} />
      </div>
    </article>
  );
}

function Discover({
  feed,
  reader,
  india,
  cards,
  refresh,
  pending,
}: {
  feed: Feed;
  reader: Reader;
  india: boolean;
  cards: (rows: Article[], trending?: boolean) => React.ReactNode;
  refresh: () => void;
  pending: number;
}) {
  const [filter, setFilter] = useState('For You'),
    [query, setQuery] = useState(''),
    [inspect, setInspect] = useState(false),
    [limit, setLimit] = useState(9);
  const tab = india ? 'India' : filter;
  const personal = tab === 'For You';
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current;
    const active = nav?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (!nav || !active) return;
    const delta = active.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    nav.scrollLeft += delta - (nav.clientWidth - active.offsetWidth) / 2;
  }, [tab]);
  const { feedback = {}, interests } = reader;
  const signals: Record<string, number> = {};
  for (const { topic, value } of Object.values(feedback)) signals[topic] = (signals[topic] || 0) + value;
  const score = (a: Article) => {
    const affinity = Math.tanh((signals[a.topic] || 0) * 0.8);
    const freshness = Math.exp(-Math.max(0, Date.now() - Date.parse(a.published)) / 172800000);
    const popularity = Math.min(1, (Math.log1p(a.views) + (a.sourceCount || 1) - 1) / 5);
    return (
      50 * affinity +
      20 * Number(interests.includes(a.topic)) +
      25 * freshness +
      5 * popularity -
      (feedback[a._id]?.value === -1 ? 200 : 0)
    );
  };
  const ranked = [...feed.stories].sort((a, b) => score(b) - score(a));
  const options = ['For You', 'All', 'Trending', 'India', ...topics.filter((t) => t !== 'India')];
  const rows = (
    personal
      ? ranked
      : tab === 'Trending'
        ? feed.trending
        : feed.stories
            .filter((a) => tab === 'All' || a.topic === tab)
            .sort((a, b) => b.published.localeCompare(a.published))
  ).filter((a) =>
    [a.title, a.summary, a.source, a.topic].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  function choose(name: string) {
    setFilter(name === 'India' ? 'For You' : name);
    setQuery('');
    setLimit(9);
    window.location.hash = name === 'India' ? 'india' : 'for-you';
  }
  return (
    <section className="discover">
      <nav ref={strip} aria-label="Discover topics" className="topic-strip">
        {options.map((name) => (
          <button key={name} aria-pressed={tab === name} onClick={() => choose(name)}>
            {name === 'For You' && <Sparkles size={18} fill="currentColor" />}
            {name}
            {name === 'For You' && <b>{ranked.length}</b>}
          </button>
        ))}
      </nav>
      <label className="digest-search">
        <Search size={20} />
        <input
          type="search"
          value={query}
          placeholder="Search by topic or keyword…"
          aria-label="Search this feed"
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(9);
          }}
        />
      </label>
      {personal ? (
        <>
          <div className="personal">
            <span>
              <Sparkles size={23} fill="currentColor" />
            </span>
            <div>
              <h1>Personalized For You Feed</h1>
              <p>
                {Object.keys(feedback).length
                  ? 'Ranked by your likes, dislikes and chosen topics.'
                  : 'Like a story to see more from that topic. Dislike it to see less.'}
              </p>
            </div>
            <button onClick={() => setInspect((v) => !v)} aria-expanded={inspect}>
              {inspect ? 'Hide weights' : 'Inspect AI Weights'}
            </button>
            <a href="#preferences">Tune Interests</a>
          </div>
          {inspect && (
            <div className="weights">
              <strong>How your feed is ranked</strong>
              <p>
                Topic reactions carry 50% of the score, recency 25%, chosen interests 20% and readership
                and source coverage 5%. A dislike also moves that story to the bottom. Tap the same thumb
                again to undo.
              </p>
              <div>
                {topics.map((t) => (
                  <span key={t}>
                    {t}{' '}
                    <b>
                      {signals[t] > 0 ? '+' : ''}
                      {signals[t] || 0}
                    </b>
                    {interests.includes(t) ? ' ★' : ''}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="digest-title">
          <h1>{tab === 'All' ? 'All stories' : tab === 'India' ? 'India news' : tab}</h1>
          <span>
            {rows.length} {rows.length === 1 ? 'story' : 'stories'}
          </span>
        </div>
      )}
      {pending > 0 && (
        <button className="refresh" onClick={refresh}>
          <Radio size={16} />
          Refresh for new coverage
        </button>
      )}
      {rows.length ? (
        cards(rows.slice(0, limit), tab === 'Trending')
      ) : (
        <Empty title="No matching stories">Try another topic or search term.</Empty>
      )}
      {rows.length > limit && (
        <button className="more" onClick={() => setLimit((v) => v + 9)}>
          Load more stories
          <ChevronDown size={16} />
        </button>
      )}
    </section>
  );
}
function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="empty">
      <BookOpen size={30} />
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
export default function Home() {
  const [viewKey, setViewKey] = useState(0);
  function navigate(id: string) {
    setDrawer(false);
    if (id === 'for-you' || id === 'india') {
      setViewKey((k) => k + 1);
      window.scrollTo(0, 0);
    }
  }
  const [location, setLocation] = useState('briefing'),
    [reader, setReader] = useState<Reader | null>(null),
    [feed, setFeed] = useState<Feed | null>(null),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [topic, setTopic] = useState(''),
    [sort, setSort] = useState('top'),
    [visible, setVisible] = useState(9),
    [pending, setPending] = useState(0),
    [online, setOnline] = useState(false),
    [drawer, setDrawer] = useState(false);
  const [saved, setSaved] = useState<Article[]>([]),
    [libMode, setLibMode] = useState('saved'),
    [savedBusy, setSavedBusy] = useState(false);
  const initial = useRef(true),
    lastPage = useRef('briefing'),
    readerRef = useRef(reader),
    sortRef = useRef(sort),
    seq = useRef(0),
    booted = useRef(false);
  useEffect(() => {
    readerRef.current = reader;
  }, [reader]);
  sortRef.current = sort;
  const page = location.split('/')[0],
    mainPage = page === 'story' ? lastPage.current : page;
  const notify = useCallback((s: string) => setMessage(s), []);
  const reload = useCallback(async () => {
    const id = ++seq.current;
    try {
      const result = await api<Feed>('feed?sort=' + sortRef.current);
      if (id === seq.current) {
        setFeed(result);
        setPending(0);
        setError('');
      }
    } catch (e) {
      if (id === seq.current) setError((e as Error).message);
    }
  }, []);
  const boot = useCallback(async () => {
    try {
      const me = await api<Reader>('me');
      setReader(me);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }, [reload]);
  useEffect(() => {
    if (!booted.current) {
      booted.current = true;
      void boot();
    }
    function changed() {
      const path = route(),
        name = path.split('/')[0];
      const returning = lastPage.current === name;
      if (name !== 'story') lastPage.current = name;
      setLocation(path);
      setDrawer(false);
      if (name !== 'story' && !returning) {
        setVisible(9);
        window.scrollTo(0, 0);
      }
    }
    changed();
    window.addEventListener('hashchange', changed);
    function keys(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        window.location.hash = 'search';
      }
    }
    window.addEventListener('keydown', keys);
    return () => {
      window.removeEventListener('hashchange', changed);
      window.removeEventListener('keydown', keys);
    };
  }, [boot]);
  useEffect(() => {
    if (initial.current) {
      initial.current = false;
      return;
    }
    if (readerRef.current) void reload();
  }, [sort, reload]);
  const ready = !!reader;
  useEffect(() => {
    if (!ready) return;
    const stream = new EventSource('/api/events');
    stream.onopen = () => setOnline(true);
    stream.onerror = () => setOnline(false);
    stream.addEventListener('article', (e: MessageEvent) => {
      setPending((n) => n + 1);
      const r = readerRef.current;
      if (r?.alerts)
        api<Article>('stories/' + e.data)
          .then((a) => {
            if (r.interests.includes(a.topic) || r.follows.includes(a.group))
              notify(a.source + ' published “' + a.title + '”');
          })
          .catch(() => {});
    });
    return () => stream.close();
  }, [ready, notify]);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(''), 4500);
    return () => clearTimeout(t);
  }, [message]);
  const savedKey = (libMode === 'saved' ? reader?.saved : reader?.follows)?.join('|') || '';
  useEffect(() => {
    if (mainPage !== 'library' || !ready) return;
    let active = true;
    setSavedBusy(true);
    api<Article[]>(libMode)
      .then((v) => {
        if (active) setSaved(v);
      })
      .catch((e) => notify(e.message))
      .finally(() => {
        if (active) setSavedBusy(false);
      });
    return () => {
      active = false;
    };
  }, [mainPage, libMode, savedKey, ready, notify]);
  async function toggle(a: Article) {
    if (!reader) return;
    const enabled = !reader.saved.includes(a._id);
    try {
      const r = await api<Reader>('reader/saved/' + a._id, 'PUT', { enabled });
      setReader(r);
      notify(enabled ? 'Story saved to your library.' : 'Story removed from your library.');
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function follow(a: Article) {
    if (!reader) return;
    const enabled = !reader.follows.includes(a.group);
    try {
      setReader(await api<Reader>('reader/follows/' + a.group, 'PUT', { enabled }));
      notify(enabled ? 'Storyline added to your library.' : 'Storyline removed from your library.');
    } catch (e) {
      notify((e as Error).message);
    }
  }
  const now = feed?.updated || new Date().toISOString(),
    filtered = feed?.stories.filter((a) => !topic || a.topic === topic) || [],
    closeStory = () => {
      window.location.hash = lastPage.current || 'briefing';
    };
  async function vote(a: Article, value: number) {
    const result = await api<{ value: 1 | -1 | 0; topic: string; likes: number }>(
      'reactions/' + a._id,
      'PUT',
      { value },
    );
    setReader((r) => {
      if (!r) return r;
      const feedback = { ...r.feedback };
      if (result.value) feedback[a._id] = { value: result.value, topic: result.topic };
      else delete feedback[a._id];
      return { ...r, feedback };
    });
    setFeed((f) => f && { ...f, likes: { ...f.likes, [a._id]: result.likes } });
    notify(
      !value
        ? 'Reaction removed.'
        : (value > 0 ? 'More ' : 'Less ') + result.topic + ' coverage in For You.',
    );
  }
  function cards(rows: Article[], trending = false) {
    return (
      reader && (
        <div className="cards">
          {(mainPage === 'for-you' || mainPage === 'india' ? rows : rows.slice(0, visible)).map((a) => (
            <StoryCard trending={trending} key={a._id} a={a} r={reader} toggle={toggle} />
          ))}
        </div>
      )
    );
  }
  return (
    <ReaderActions.Provider value={{ vote, counts: feed?.likes || {}, notify }}>
      <a
        href="#main"
        className="skip"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="masthead">
        <div className="mast-inner">
          <a className="brand" href="#briefing" aria-label="ByteNews, briefing">
            <GlobeMark />
            <span>ByteNews</span>
          </a>
          <nav className="desktop-nav" aria-label="Main">
            {sections.map(([id, name]) => (
              <a
                onClick={() => navigate(id)}
                href={'#' + id}
                key={id}
                className={mainPage === id ? 'selected' : ''}
                aria-current={mainPage === id ? 'page' : undefined}
              >
                {name}
              </a>
            ))}
          </nav>
          <div className="tools">
            <button className="search-button" onClick={() => (window.location.hash = 'search')}>
              <Search size={17} />
              <span>Search</span>
              <kbd>⌘ K</kbd>
            </button>
            <button
              className="round"
              aria-label="Reader preferences"
              title="Reader preferences"
              onClick={() => (window.location.hash = 'preferences')}
            >
              <SlidersHorizontal size={18} />
            </button>
            <button
              className="round mobile-menu"
              aria-expanded={drawer}
              aria-label="Open navigation"
              onClick={() => setDrawer(!drawer)}
            >
              {drawer ? <X /> : <Menu />}
            </button>
          </div>
        </div>
        {drawer && (
          <nav className="mobile-nav">
            {sections.map(([id, name]) => (
              <a key={id} onClick={() => navigate(id)} href={'#' + id}>
                {name}
              </a>
            ))}
          </nav>
        )}
      </header>
      <main id="main" tabIndex={-1} className="main">
        {error && (
          <div role="alert" className="error">
            {error} <button onClick={() => void boot()}>Try again</button>
          </div>
        )}
        {(!feed || !reader) && !error && (
          <div className="loader">
            <LoaderCircle className="spin" /> Loading the briefing…
          </div>
        )}
        {reader && feed && (
          <>
            {(mainPage === 'for-you' || mainPage === 'india') && (
              <Discover
                key={viewKey}
                feed={feed}
                reader={reader}
                india={mainPage === 'india'}
                cards={cards}
                pending={pending}
                refresh={reload}
              />
            )}
            {mainPage === 'briefing' && (
              <>
                <section className="page-heading">
                  <div>
                    <div className="edition">
                      <span className={'live-dot ' + (online ? 'on' : '')} />
                      {online ? 'Live edition' : 'News edition'}
                    </div>
                    <h1>
                      The daily briefing<span className="period">.</span>
                    </h1>
                  </div>
                  <div className="date">
                    <CalendarDays size={16} />
                    <time>
                      {new Date(now).toLocaleDateString('en-US', {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                        year: 'numeric',
                        timeZone: 'UTC',
                      })}
                    </time>
                  </div>
                </section>
                <div className="lead-grid">
                  {feed.featured && <Hero a={feed.featured} r={reader} toggle={toggle} />}
                  <Trending rows={feed.trending} />
                </div>
                <section className="coverage">
                  <div className="section-head">
                    <div className="section-title">
                      <span className="section-rule" />
                      <h2>Latest coverage</h2>
                    </div>
                    <div className="select-wrap">
                      <SlidersHorizontal size={15} />
                      <select
                        aria-label="Feed order"
                        value={sort}
                        onChange={(e) => setSort(e.target.value)}
                      >
                        <option value="top">Top stories</option>
                        <option value="latest">Most recent</option>
                      </select>
                      <ChevronDown size={14} />
                    </div>
                  </div>
                  <div className="filters" aria-label="Filter stories by topic">
                    <a className="chip discover-link" href="#for-you">
                      <Sparkles size={14} /> For You
                    </a>
                    {['', ...topics].map((t) => (
                      <button
                        className={t === topic ? 'chip current' : 'chip'}
                        aria-pressed={t === topic}
                        key={t}
                        onClick={() => {
                          setTopic(t);
                          setVisible(9);
                        }}
                      >
                        {t || 'All stories'}
                      </button>
                    ))}
                  </div>
                  {pending > 0 && (
                    <button className="refresh" onClick={() => void reload()}>
                      <Radio size={16} />
                      {pending} new {pending === 1 ? 'report' : 'reports'} available · Refresh
                    </button>
                  )}
                  {filtered.length ? (
                    cards(filtered)
                  ) : (
                    <Empty title="No stories in this view">
                      Choose another topic or refresh after the next feed update.
                    </Empty>
                  )}
                  {filtered.length > visible && (
                    <button className="more" onClick={() => setVisible((v) => v + 9)}>
                      Load more stories <ChevronDown size={16} />
                    </button>
                  )}
                </section>
              </>
            )}
            {mainPage === 'storylines' && (
              <>
                <SectionTitle
                  icon={<Network />}
                  title="Storylines"
                  subtitle="Follow an event across publishers and see how the reporting develops."
                />
                <div className="storyline-list">
                  {feed.groups.length ? (
                    feed.groups.slice(0, visible).map((a) => (
                      <article key={a.group}>
                        <div className="line-marker">
                          <Network size={25} />
                        </div>
                        <div>
                          <span className={topicName(a.topic)}>{a.topic}</span>
                          <h2>
                            <a href={'#story/' + a._id}>{a.title}</a>
                          </h2>
                          <p className="source-line">
                            {a.reportCount} reports <i /> {a.sources?.join(', ')} <i />{' '}
                            {age(a.published)}
                          </p>
                        </div>
                        <button className="outline" onClick={() => follow(a)}>
                          {reader.follows.includes(a.group) ? <Check size={16} /> : <Radio size={16} />}{' '}
                          {reader.follows.includes(a.group) ? 'Following' : 'Follow'}
                        </button>
                      </article>
                    ))
                  ) : (
                    <Empty title="The next storyline is developing">
                      Related reports appear here as the newsrooms publish updates.
                    </Empty>
                  )}
                </div>
                {feed.groups.length > visible && (
                  <button className="more" onClick={() => setVisible((v) => v + 9)}>
                    More storylines
                  </button>
                )}
              </>
            )}
            {mainPage === 'research' && <Research examples={feed.trending} />}
            {mainPage === 'search' && <SearchDesk reader={reader} toggle={toggle} />}
            {mainPage === 'library' && (
              <>
                <SectionTitle
                  icon={<Library />}
                  title="Your library"
                  subtitle="Return to saved reporting and the storylines you follow."
                />
                <div className="filters">
                  <button
                    className={'chip ' + (libMode === 'saved' ? 'current' : '')}
                    onClick={() => setLibMode('saved')}
                  >
                    Saved stories ({reader.saved.length})
                  </button>
                  <button
                    className={'chip ' + (libMode === 'following' ? 'current' : '')}
                    onClick={() => setLibMode('following')}
                  >
                    Following ({reader.follows.length})
                  </button>
                </div>
                {savedBusy ? (
                  <div className="loader">Loading saved stories…</div>
                ) : saved.length ? (
                  cards(saved)
                ) : (
                  <Empty
                    title={
                      libMode === 'saved' ? 'Your reading list starts here' : 'Follow a developing event'
                    }
                  >
                    {libMode === 'saved'
                      ? 'Use the bookmark on a story to keep it here.'
                      : 'Open a storyline and select Follow.'}{' '}
                    <a href={libMode === 'saved' ? '#briefing' : '#storylines'}>
                      Browse {libMode === 'saved' ? 'the briefing' : 'storylines'}
                    </a>
                  </Empty>
                )}
                {saved.length > visible && (
                  <button className="more" onClick={() => setVisible((v) => v + 9)}>
                    Show more
                  </button>
                )}
              </>
            )}
            {mainPage === 'preferences' && (
              <Preferences
                reader={reader}
                change={(r) => {
                  setReader(r);
                  void reload();
                }}
                notify={notify}
              />
            )}
            {mainPage === 'sources' && <Sources />}
            {mainPage === 'admin' && <Admin />}
            {![
              'briefing',
              'for-you',
              'india',
              'storylines',
              'research',
              'library',
              'preferences',
              'sources',
              'admin',
              'search',
            ].includes(mainPage) && (
              <Empty title="Page unavailable">
                <a href="#briefing">Return to the briefing</a>
              </Empty>
            )}
          </>
        )}
      </main>
      <footer>
        <div>
          <a className="foot-brand" href="#briefing">
            <GlobeMark />
            ByteNews
          </a>
          <nav aria-label="Footer">
            <a href="#sources">News sources</a>
            <a href="/images/credits.html">Photo credits</a>
            <a href="#preferences">Preferences</a>
          </nav>
        </div>
      </footer>
      {page === 'story' && reader && (
        <Dialog close={closeStory}>
          <StoryDetail
            key={location}
            id={location.slice(6)}
            reader={reader}
            toggle={toggle}
            follow={follow}
            close={closeStory}
          />
        </Dialog>
      )}
      {message && (
        <div className="toast" role="status">
          <Check size={17} />
          {message}
          <button aria-label="Dismiss message" onClick={() => setMessage('')}>
            <X size={15} />
          </button>
        </div>
      )}
    </ReaderActions.Provider>
  );
}
export function SectionTitle({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="sub-heading">
      <div className="section-symbol">{icon}</div>
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </div>
  );
}
