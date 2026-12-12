export type ComparisonData = {
  sources: number;
  figures: { source: string; values: string[] }[];
  common: string[];
  context: string[];
};
export type Metrics = {
  topics: { topic: string; stories: number; views: number }[];
  reports: number;
  events: number;
  publishers: number;
  summaries: number;
};
export function Comparison({ data }: { data: ComparisonData }) {
  return (
    <section className="comparison">
      <h3>Coverage check</h3>
      <p>
        {data.sources === 1
          ? 'One publisher covers the main event.'
          : data.sources + ' publishers cover the same event.'}
        {data.context.length > 0 && ' ' + data.context.join(' and ') + ' cover related topics.'}
      </p>
      {data.figures.length > 1 && (
        <>
          <h4>Figures to compare</h4>
          {data.figures.map((item) => (
            <p key={item.source}>
              <strong>{item.source}</strong> {item.values.join(', ')}
            </p>
          ))}
          {data.common.length > 0 && <p>Repeated figures include {data.common.join(', ')}.</p>}
          <small>
            Check the units, dates and definitions in the original reports before comparing figures.
          </small>
        </>
      )}
    </section>
  );
}
export function DeskMetrics({ data }: { data: Metrics }) {
  const max = Math.max(1, ...data.topics.map((t) => t.stories));
  return (
    <section className="metrics">
      <h2>Coverage in the past 24 hours</h2>
      <p>
        {data.reports} published reports from {data.publishers} publishers, grouped into {data.events}{' '}
        stories. {data.summaries} use AI-selected excerpts.
      </p>
      {data.topics.map((t) => (
        <div className="metric" key={t.topic}>
          <strong>{t.topic}</strong>
          <meter aria-label={t.topic + ' stories'} min="0" max={max} value={t.stories} />
          <span>
            {t.stories} stories, {t.views} reads
          </span>
        </div>
      ))}
      <hr />
    </section>
  );
}
