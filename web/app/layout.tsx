import type { Metadata } from 'next';
import './style.css';
export const metadata: Metadata = {
  title: 'NewsSphere AI | The daily briefing',
  description:
    'Explore developing stories, compare reporting and research the news with linked sources.',
  icons: { icon: '/mark.svg' },
};
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
