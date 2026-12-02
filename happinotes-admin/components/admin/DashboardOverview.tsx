'use client';

import { usePanelMotion } from '@/components/admin/usePanelMotion';
import { useState } from 'react';
import Link from 'next/link';
import type { AnalyticsSnapshot } from '@/lib/admin-dashboard-charts';

const metricIcons = [
  'M4 5c3-1 5-1 8 1 3-2 5-2 8-1v14c-3-1-5-1-8 1-3-2-5-2-8-1V5Zm8 1v14',
  'M4 10v4m4-8v12m4-15v18m4-15v12m4-8v4',
  'M15 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m14-6a4 4 0 0 1 4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3-3a4 4 0 0 1 0 7',
  'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z',
];

function Calendar({ today }: { today: Date }) {
  const [offset, setOffset] = useState(0);
  const first = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return <section aria-label="Calendar" className="admin-surface admin-calendar p-4">
    <div className="flex items-center justify-between"><h2>Calendar</h2><div className="flex gap-1">
      <button type="button" aria-label="Previous month" onClick={() => setOffset(value => value - 1)}>‹</button>
      <button type="button" aria-label="Next month" onClick={() => setOffset(value => value + 1)}>›</button>
    </div></div>
    <p aria-live="polite" className="my-3 text-xs font-semibold">{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
    <div className="admin-calendar-days">
      {['Mo','Tu','We','Th','Fr','Sa','Su'].map(label => <strong key={label}>{label}</strong>)}
      {Array.from({ length: days }, (_, i) => <span key={i} aria-current={offset === 0 && i + 1 === today.getDate() ? 'date' : undefined}
        style={i === 0 ? { gridColumnStart: (first.getDay() + 6) % 7 + 1 } : undefined}>{i + 1}</span>)}
    </div>
  </section>;
}

export default function DashboardOverview({ data }: { data: AnalyticsSnapshot }) {
  const [filter, setFilter] = useState('All');
  const listMotion = usePanelMotion<HTMLUListElement>(filter);
  const books = data.books?.filter(item => item.contentType === 'lifebook');
  const tiles = [
    { label: 'Life Books', count: books?.length, href: '/admin/story-books' },
    { label: 'Happy Bites', count: data.bites?.length, href: '/admin/happy-bites' },
    { label: 'Accounts', count: data.users?.length, href: '/admin/users' },
    { label: 'Active Pro', count: data.stats?.activePremiumSubscribers, href: '/admin/google-play?tab=subscriptions' },
  ];
  const catalog = [
    ...(books ?? []).map(item => ({ ...item, kind: 'Life Book', status: item.status === 'live' ? 'Published' : item.status === 'coming_soon' ? 'Coming soon' : item.status === 'draft' ? 'Draft' : 'Unknown' })),
    ...(data.bites ?? []).map(item => ({ ...item, kind: 'Happy Bite', status: item.published ? 'Published' : 'Draft' })),
  ];
  const published = catalog.filter(item => item.status === 'Published').length;
  const recent = catalog.filter(item => filter === 'All' || item.kind === filter)
    .sort((a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0)).slice(0, 5);
  const complete = (filter === 'Happy Bite' || books != null) && (filter === 'Life Book' || data.bites != null);
  return <div className="admin-overview">
    <div className="min-w-0 space-y-4">
      <div className="admin-metrics">{tiles.map(({ label, count, href }, i) => <Link href={href} key={label} className="admin-metric">
        <span className="admin-metric-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={metricIcons[i]} /></svg></span>
        <span><small>{label}</small><strong>{count == null ? '—' : count.toLocaleString()}</strong></span>
      </Link>)}</div>
      <section className="admin-surface overflow-hidden px-4 py-3" aria-label="Recent library additions">
        <h2>Recent library additions</h2>
        <div className="admin-library-tabs" aria-label="Library filter">{['All', 'Life Book', 'Happy Bite'].map(kind => <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => setFilter(kind)}>{kind === 'All' ? 'All' : kind + 's'}</button>)}</div>
        <ul ref={listMotion}>{recent.map((item, i) => <li className="admin-library-row" key={item._id || i}>
          <span className="truncate font-semibold" title={item.title}>{item.title || 'Untitled'}</span>
          <span className="admin-kind">{item.kind}</span>
          <time className="hidden text-default-500 sm:block">{item.createdAt && Number.isFinite(Date.parse(item.createdAt)) ? new Date(item.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'}</time>
          <span className="admin-status" data-published={item.status === 'Published'}>{item.status}</span>
        </li>)}</ul>
        {!recent.length && <p className="py-5 text-sm text-default-500">{complete ? 'No titles in this view yet.' : 'Library data is unavailable.'}</p>}
      </section>
    </div>
    <aside className="min-w-0 space-y-3">
      <Calendar today={new Date(data.loadedAt)} />
      <section className="admin-surface px-4 py-3">
        <h2>Publication progress</h2>
        {books && data.bites ? <>
          <p className="mt-2 flex items-end justify-between gap-2 text-xs"><span>Published titles</span><strong>{catalog.length ? Math.round(100 * published / catalog.length) : 0}%</strong></p>
          <progress className="admin-publication-progress" aria-label="Published titles" value={published} max={catalog.length || 1} />
          <p className="text-xs text-default-500">{published} of {catalog.length} titles published</p>
        </> : <p className="mt-2 text-xs text-default-500">Library data is unavailable.</p>}
      </section>
    </aside>
  </div>;
}
