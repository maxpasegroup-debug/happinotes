'use client';

import { useEffect, useState } from 'react';
import { Button, Spinner } from '@heroui/react';
import { apiRequest } from '@/lib/api';
import { locationMessage, type SecurityGeo, type SecurityUser } from '@/lib/user-security';

export type NetworkReport = { scope: 'customers' | 'blocked' | 'deletions'; limit?: number; query?: string; ip: boolean; location: boolean };
type Page = { users: SecurityUser[]; total: number; totalPages: number };
const pageSize = 7; // User Security returns seven customers per page.

function ReportRow({ user, report }: { user: SecurityUser; report: NetworkReport }) {
  const network = user.network;
  const login = user.loginHistory?.find(item => item.publicIp);
  const [lookup, setLookup] = useState<SecurityGeo>();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  const geo = network?.geo?.status === 'approximate' ? network.geo : lookup;
  async function lookupLocation() {
    setPending(true); setProblem('');
    try {
      const deviceId = user.devices?.find(device => device._id === network?._id)?._id;
      const params = new URLSearchParams({ userId: user.id, fields: 'geo', ...(deviceId && { deviceId }) });
      const response = await fetch(`/api/admin/user-network?${params}`, { headers: { Authorization: `Bearer ${localStorage.getItem('admin_token') || ''}` }, cache: 'no-store', signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error('Could not look up this IP location. Please retry.');
      const result = await response.json();
      if (result.userId !== user.id || result.publicIp !== network?.publicIp || result.deviceId !== deviceId) throw new Error('The device report changed. Reopen the report to refresh it.');
      if (result.geo?.status === 'approximate') setLookup(result.geo);
      else setProblem(locationMessage(result.geo?.status));
    } catch (error) { setProblem(error instanceof Error ? error.message : 'IP lookup failed.'); }
    finally { setPending(false); }
  }
  const place = geo && [geo.city, geo.region, geo.country].filter(Boolean).join(', ');
  const shared = network?.deviceLocation;
  const checked = network?.lastSeen;
  const fields: [string, string][] = [];
  if (report.ip) {
    fields.push(['Public IP', network?.publicIp || 'Not reported']);
    if (!network?.publicIp && login?.publicIp) fields.push(['Last recorded login IP', login.publicIp]);
    if (network?.deviceIp) fields.push(['Device IP', network.deviceIp]);
    if (network?.networkType || network?.carrier) fields.push(['Connection', [network.networkType, network.carrier].filter(Boolean).join(' · ')]);
  }
  if (report.location) {
    const coordinates = typeof geo?.latitude === 'number' && typeof geo.longitude === 'number' ? `${geo.latitude}, ${geo.longitude}` : '';
    fields.push(['Approximate IP location', [place, coordinates].filter(Boolean).join(' · ') || 'No saved estimate']);
    fields.push(['Last shared device location', shared
      ? [`${shared.latitude}, ${shared.longitude}`, shared.accuracy != null && `±${shared.accuracy} m`, shared.capturedAt && new Date(shared.capturedAt).toLocaleString(), shared.mocked && 'Reported as mock'].filter(Boolean).join(' · ')
      : 'No saved coordinates']);
    if (network?.locationStatus?.state && network.locationStatus.state !== 'ready') fields.push(['Location sharing status', network.locationStatus.state.replaceAll('_', ' ')]);
  }
  return <li className="space-y-1 border-t border-divider py-2">
    <p className="font-medium">{user.name || user.email || 'Unnamed customer'}</p>
    {checked && <p className="text-xs text-default-500">Device report · {new Date(checked).toLocaleString()}</p>}
    <dl className="space-y-1">{fields.map(([label, value]) => <div key={label}>
      <dt className="inline text-default-500">{label} </dt><dd className="inline">{value}</dd>
    </div>)}</dl>
    {report.location && network?.publicIp && !geo && <Button size="sm" variant="flat" isLoading={pending} onPress={lookupLocation}>Look up IP location</Button>}
    {problem && <p role="status" className="text-xs text-default-500">{problem}</p>}
    {lookup?.source === 'DB-IP Lite' && <a href="https://db-ip.com/" target="_blank" rel="noreferrer" className="text-xs underline">IP Geolocation by DB-IP</a>}
  </li>;
}

export default function CustomerNetworkReport({ report, open }: { report: NetworkReport; open: boolean }) {
  const [enabled, setEnabled] = useState(open);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const params = new URLSearchParams({ page: String(page), cohort: report.scope, query: report.query || '' });
    apiRequest<Page>(`/admin/user-security?${params}`, 'GET', undefined, localStorage.getItem('admin_token') || '')
      .then(result => { if (current) setData(result); })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load User Security records.'); });
    return () => { current = false; };
  }, [enabled, page, report.scope, report.query, retry]);
  function movePage(next: number) {
    setData(null);
    setPage(next);
  }
  if (!enabled) return <Button size="sm" variant="flat" onPress={() => setEnabled(true)}>View current records</Button>;
  if (error) return <div role="alert" className="space-y-1"><p>{error}</p><Button size="sm" onPress={() => { setError(''); setRetry(n => n + 1); }}>Retry report</Button></div>;
  if (!data) return <Spinner size="sm" label="Loading User Security records" />;
  const offset = (page - 1) * pageSize;
  const limit = Math.min(data.total, report.limit ?? data.total);
  const rows = data.users.slice(0, Math.max(0, limit - offset));
  const cohort = { customers: 'customer accounts', deletions: 'customers with active deletion requests', blocked: 'blocked customers' }[report.scope];
  return <section aria-label="Customer network report" className="space-y-2 text-sm">
    <p>{rows.length ? `Showing ${offset + 1}–${offset + rows.length} of ${data.total} ${cohort}, newest accounts first.` : `No matching ${cohort} on this page.`}</p>
    <ul>{rows.map(user => <ReportRow key={user.id} user={user} report={report} />)}</ul>
    {(page > 1 || offset + pageSize < limit) && <div className="flex gap-2">
      <Button size="sm" isDisabled={page === 1} onPress={() => movePage(page - 1)}>Previous</Button>
      <Button size="sm" isDisabled={offset + pageSize >= limit} onPress={() => movePage(page + 1)}>Next</Button>
    </div>}
  </section>;
}
