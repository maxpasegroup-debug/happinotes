'use client';

import { usePanelMotion } from '@/components/admin/usePanelMotion';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFloatingPosition } from './useFloatingPosition';
import CustomerNetworkReport, { type NetworkReport } from './CustomerNetworkReport';
import AssistantAnimation from './AssistantAnimation';
import { Alert, Button, Card, CardBody, Chip, Dropdown, DropdownItem, DropdownMenu, DropdownTrigger, Input, Listbox, ListboxItem, Modal, ModalBody, ModalContent, ScrollShadow, Select, SelectItem, Spinner, Textarea } from '@heroui/react';
import { apiRequest } from '@/lib/api';

type Mode = { id: string; label: string; prompt: string };
type Proposal = { title: string; field: 'title' | 'description' | 'language' | 'category'; before: string; after: string; appliedAt?: string };
type Navigation = { label: string; href: string; automatic: boolean };
const panelLink = (nav?: Navigation) => nav && /^\/admin\/[a-z-]+(?:\/new)?(?:\?tab=[a-z]+)?$/.test(nav.href) ? nav : undefined;
type Turn = { networkReport?: NetworkReport; navigation?: Navigation; _id: string; question: string; answer: string; mode: string; createdAt: string; updatedAt: string; sources: string[]; proposal?: Proposal; approval?: string };
type History = { turns: Turn[]; modes: Mode[]; hasMore: boolean };
const token = () => localStorage.getItem('admin_token') || '';
const problem = (error: unknown) => ({ message: error instanceof Error ? error.message : 'The request could not be completed.' });
const historyPath = '/admin/assistant/history';
function historyUrl(search: string, before?: string) {
  const params = new URLSearchParams();
  if (search.trim()) params.set('q', search.trim());
  if (before) params.set('before', before);
  return params.size ? `${historyPath}?${params}` : historyPath;
}
function panelLocation() {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return window.location.pathname + (tab && /^[a-z]+$/.test(tab) ? '?tab=' + tab : '');
}

const quickPrompts = [
  { id: 'ask', label: 'Open Dashboard', prompt: 'Open the dashboard tab' },
  { id: 'drafts', label: 'Draft review', prompt: 'Which drafts should I review next?' },
  { id: 'health', label: 'System health', prompt: 'Summarize the latest API and database health measurements.' },
];

function quickReply(question: string, turns: Turn[], regenerate = false) {
  const context = turns.slice(-5).map(turn => ({ question: turn.question.slice(0, 1200), answer: turn.answer.slice(0, 1200) }));
  return apiRequest<{ turn: Turn }>('/admin/assistant/quick-chat', 'POST', { question, mode: 'ask', currentPage: panelLocation(), context, regenerate }, token());
}

// Chat history stores source labels, including ones written before source links existed.
const sourcePages = new Map([
  ['System Status', '/admin/system-status'],
  ['Subscription plans', '/admin/google-play?tab=subscriptions'],
  ['Catalog totals', '/admin/dashboard'],
  ['Life Books', '/admin/story-books'],
  ['Happy Bites', '/admin/happy-bites'],
  ['Content library', '/admin/featured'],
  ['Featured', '/admin/featured'],
  ['User Security', '/admin/user-security'],
  ['Deletion requests', '/admin/deletion-requests'],
]);

function sourceDestinations(source: string, navigation?: Navigation): { label: string; href?: string }[] {
  if (source === 'User Security and deletion queue') {
    return ['User Security', 'Deletion requests'].map(label => ({ label, href: sourcePages.get(label) }));
  }
  let href = sourcePages.get(source);
  if (source.startsWith('Happy Bite · ')) href = '/admin/happy-bites';
  if (source.startsWith('Content · ')) href = '/admin/story-books';
  if (source === 'Admin navigation') href = navigation?.href ?? '/admin/assistant';
  return [{ label: source, href }];
}

const iconPaths: Record<string, string> = {
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  ask: 'M20 11a8 8 0 0 1-8 8H9l-5 2 1-4a8 8 0 1 1 15-6Z M8 11h8',
  books: 'M12 6c-3-2-6-2-9-1v13c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Zm0 0v13',
  bites: 'M4 10v4m4-8v12m4-15v18m4-15v12m4-8v4',
  drafts: 'M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 12h8m-8 4h5',
  featured: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-3-5.5 3 1-6.2L3 9.6l6.2-.9Z',
  languages: 'M3 6h12M9 3v3m3 0c-1 5-4 8-8 10m2-7c1 3 3 5 6 7m2 4 4-10 4 10m-6.5-3h5',
  access: 'M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3',
  security: 'M12 3 4 6v5c0 5 5 9 8 10 3-1 8-5 8-10V6Zm-3 9 2 2 4-5',
  deletions: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  subscriptions: 'M3 5h18v14H3z M3 10h18m-14 5h4',
  store: 'M4 10v11h16V10M3 10l2-6h14l2 6c-2 3-4 2-6 0-2 2-4 2-6 0-2 2-4 3-6 0Zm6 11v-6h6v6',
  health: 'M2 12h5l3-8 4 16 3-8h5',
  manage: 'm4 16 11-11 4 4L8 20l-5 1Zm9-9 4 4',
  send: 'M12 19V5m-6 6 6-6 6 6',
  expand: 'M7 17 19 5M9 5h10v10',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3m-6 14 3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3',
  close: 'm6 6 12 12M18 6 6 18',
  search: 'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  more: 'M4 12h1m6 0h1m6 0h1',
};
function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} className="shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={iconPaths[name] ?? iconPaths.ask} /></svg>;
}

function OutgoingBubble({ text }: { text: string }) {
  return <p className="ms-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm leading-6 text-primary-foreground [overflow-wrap:anywhere] dark:text-zinc-950">
    <span className="sr-only">You: </span>{text}
  </p>;
}

function AssistantBubble({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 items-start gap-2 pe-[6%]">
    <span className="mt-1 grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary"><Icon name="ask" size={15} /></span>
    <div className="min-w-0 max-w-[70ch]">
      <div className="mb-1.5 text-xs font-semibold text-default-500">HappiNotes assistant</div>
      <div className="w-fit max-w-full space-y-3 rounded-2xl rounded-tl-sm border border-divider bg-content2 px-4 py-3 [overflow-wrap:anywhere]">{children}</div>
    </div>
  </div>;
}

function ReplyProgress({ compact = false }: { compact?: boolean }) {
  return <div role="status" className="flex items-center gap-2 text-sm text-default-600">
    {compact ? <Spinner size="sm" aria-hidden="true" /> :
      <AssistantAnimation src="/admin/assistant-thinking.lottie" className="aspect-[200/131] w-20 sm:w-24">
        <Icon name="ask" size={22} />
      </AssistantAnimation>}
    Checking panel records…
  </div>;
}

type Overlay = { anchor: { x: number; y: number }; isOpen: boolean; onOpenChange: (open: boolean) => void };

export default function AssistantConversation({ overlay }: { overlay?: Overlay }) {
  const temporary = !!overlay;
  const router = useRouter();
  const modal = useFloatingPosition('happinotes.quick-chat.modal', overlay?.anchor);
  const [freshReport, setFreshReport] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [modes, setModes] = useState<Mode[]>([]);
  const [mode, setMode] = useState('ask');
  const modeMotion = usePanelMotion<HTMLElement>(mode);
  const [question, setQuestion] = useState('');
  const [more, setMore] = useState(false);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const [operation, setOperation] = useState('');
  const [error, setError] = useState<{ message: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ turn: Turn; draft: string } | null>(null);
  const [removal, setRemoval] = useState<Turn | 'all' | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const query = search.trim();
  const loading = !temporary && loadedQuery !== query;
  const missingModes = !temporary && !modes.length;
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef({ text: '', id: '' });
  const busy = useRef(false);

  useEffect(() => {
    if (!error) return;
    const timeout = window.setTimeout(() => setError(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [error]);

  useEffect(() => {
    if (temporary) return;
    let current = true;
    setLoadedQuery(null); setError(null); setHistoryFailed(false);
    const timer = window.setTimeout(async () => {
      try {
        const data = await apiRequest<History>(historyUrl(query), 'GET', undefined, token());
        if (!current) return;
        setModes(data.modes);
        setTurns(data.turns); setMore(data.hasMore);
      } catch (reason) {
        if (current) { setError(problem(reason)); setHistoryFailed(true); }
      } finally { if (current) setLoadedQuery(query); }
    }, query ? 200 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [reload, query, temporary]);

  async function perform(name: string, work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true; setOperation(name); setError(null);
    try { await work(); } catch (reason) { setError(problem(reason)); }
    finally { busy.current = false; setOperation(''); }
  }
  function send() {
    const text = question.trim();
    if (!text || missingModes || query || loading || historyFailed || removal || editing) return;
    void perform('send', async () => {
      const signature = JSON.stringify([mode, text]);
      if (!temporary && request.current.text !== signature) request.current = { text: signature, id: crypto.randomUUID() };
      const originPage = window.location.pathname + window.location.search;
      const { turn } = temporary ? await quickReply(text, turns) :
        await apiRequest<{ turn: Turn }>('/admin/assistant/chat', 'POST', { question: text, mode, currentPage: panelLocation(), requestId: request.current.id }, token());
      if (turn.networkReport) setFreshReport(turn._id);
      setTurns(previous => [...previous.filter(t => t._id !== turn._id), turn]); setQuestion(''); request.current.text = '';
      const nav = panelLink(turn.navigation);
      if (nav?.automatic && log.current?.isConnected && document.visibilityState === 'visible' && originPage === window.location.pathname + window.location.search) {
        overlay?.onOpenChange(false);
        router.push(nav.href);
        return;
      }
      requestAnimationFrame(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; input.current?.focus(); });
    });
  }
  function earlier() {
    void perform('history', async () => {
      const previousHeight = log.current?.scrollHeight ?? 0;
      const data = await apiRequest<History>(historyUrl(query, turns[0]._id), 'GET', undefined, token());
      setTurns(previous => [...data.turns, ...previous]); setMore(data.hasMore);
      requestAnimationFrame(() => { if (log.current) log.current.scrollTop += log.current.scrollHeight - previousHeight; });
    });
  }
  function saveEdit() {
    if (!editing) return;
    const { turn, draft } = editing;
    void perform('edit', async () => {
      const result = temporary ? await quickReply(draft.trim(), turns.slice(0, turns.indexOf(turn)), true) :
        await apiRequest<{ turn: Turn }>(`${historyPath}/${turn._id}`, 'PATCH',
        { question: draft.trim(), updatedAt: turn.updatedAt, currentPage: panelLocation() }, token());
      if (result.turn.networkReport) setFreshReport(turn._id);
      setTurns(items => items.map(item => item._id === turn._id ? { ...result.turn, _id: turn._id, createdAt: turn.createdAt } : item));
      setEditing(null);
      if (query) setReload(value => value + 1);
    });
  }
  function removeHistory() {
    if (!removal) return;
    void perform('remove', async () => {
      if (!temporary) await apiRequest(removal === 'all' ? historyPath : `${historyPath}/${removal._id}`, 'DELETE', undefined, token());
      if (removal === 'all') {
        setTurns([]); setMore(false); setSearch(''); setQuestion(''); request.current.text = '';
      } else {
        setTurns(items => items.filter(item => item._id !== removal._id));
        if (turns.length === 1 && more) setReload(value => value + 1);
      }
      setRemoval(null);
    });
  }
  function apply(turn: Turn) {
    void perform(turn._id, async () => {
      if (temporary) {
        if (!turn.proposal) return;
        const { appliedAt } = await apiRequest<{ appliedAt: string }>('/admin/assistant/quick-chat/apply', 'POST', { approval: turn.approval }, token());
        const proposal = { ...turn.proposal, appliedAt };
        setTurns(previous => previous.map(item => item._id === turn._id ? { ...item, proposal } : item));
        return;
      }
      const result = await apiRequest<{ turn: Turn }>(`/admin/assistant/history/${turn._id}/apply`, 'POST', {}, token());
      setTurns(previous => previous.map(item => item._id === turn._id ? result.turn : item));
    });
  }
  function chooseMode(id: string, prompt?: string) {
    const next = modes.find(item => item.id === id);
    if (next) { setMode(id); setQuestion(prompt ?? next.prompt); input.current?.focus(); }
  }
  const visible = overlay?.isOpen ?? true;
  useEffect(() => {
    if (!visible || loading) return;
    const frame = requestAnimationFrame(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; });
    return () => cancelAnimationFrame(frame);
  }, [visible, loading]);

  const sending = operation === 'send';
  useEffect(() => {
    if (sending && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [sending]);

  const selected = modes.find(item => item.id === mode);
  const suggestions = temporary ? quickPrompts : modes.filter(item => ['ask', 'drafts', 'health'].includes(item.id)).map(item =>
    item.id === 'ask' ? quickPrompts[0] : item);
  const unavailable = !!operation || loading || historyFailed || missingModes || !!removal || !!editing;
  const modeSelect = <Select aria-label="Chat mode" label="Chat mode" labelPlacement="inside" variant="flat" size="sm" items={modes}
      selectedKeys={selected ? [mode] : []} disallowEmptySelection isDisabled={unavailable} onChange={event => chooseMode(event.target.value)}
      startContent={<Icon name={mode} />} className="shrink-0 border-b border-divider bg-content1 px-4 py-2 md:hidden">
      {item => <SelectItem data-own-tooltip key={item.id} textValue={item.label} startContent={<Icon name={item.id} />}>{item.label}</SelectItem>}
    </Select>;

  const workspace = <div id={overlay ? 'admin-quick-chat' : undefined} className={`flex min-h-0 w-full flex-1 flex-col overflow-hidden ${overlay ? '' : 'md:flex-row'}`}>
    {!overlay && <aside className="hidden min-h-0 w-56 shrink-0 flex-col border-r border-divider bg-content2/40 md:flex xl:w-64">
      <h3 className="px-5 pb-2 pt-5 text-xs font-semibold text-default-500">Chat modes</h3>
      <ScrollShadow className="relative min-h-0 flex-1 overscroll-contain px-3 pb-4">
        <Listbox aria-label="Chat modes" items={modes} selectionMode="single" disallowEmptySelection hideSelectedIcon
          selectedKeys={[mode]} disabledKeys={operation ? modes.map(item => item.id) : []} onSelectionChange={keys => {
            if (keys !== 'all') chooseMode(String(keys.values().next().value));
          }}
          emptyContent={loading ? <Spinner size="sm" aria-label="Loading modes" /> : 'Modes unavailable'} variant="flat"
          itemClasses={{ base: 'min-h-10 rounded-lg px-3 data-[selected=true]:bg-primary/10 data-[selected=true]:text-primary', title: 'text-sm' }}>
          {item => <ListboxItem data-own-tooltip key={item.id} textValue={item.label} startContent={<Icon name={item.id} />}>{item.label}</ListboxItem>}
        </Listbox>
      </ScrollShadow>
    </aside>}
    {!overlay && modeSelect}
    <section ref={modeMotion} aria-label="Assistant conversation" className="flex min-h-0 min-w-0 flex-1 flex-col bg-content1">
      {removal && <div className="shrink-0 border-b border-divider px-4 py-2 sm:px-8">
        <div role="group" aria-label="Confirm deletion" className="mx-auto flex max-w-4xl flex-wrap items-center gap-2">
          <p className="min-w-36 flex-1 text-sm">{removal === 'all' ? 'Permanently clear your entire chat history?' : 'Delete this question and its reply?'}</p>
          <Button size="sm" variant="light" autoFocus isDisabled={!!operation} onPress={() => setRemoval(null)}>Cancel</Button>
          <Button size="sm" color="danger" isLoading={operation === 'remove'} onPress={removeHistory}>{removal === 'all' ? 'Clear all history' : 'Delete exchange'}</Button>
        </div>
      </div>}
      <div ref={log} role="region" tabIndex={0} aria-label={temporary ? 'Quick conversation' : 'Saved conversation'} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-8">
        {loading ? <div className="grid h-full place-items-center"><Spinner size="sm" label="Loading conversation" /></div>
          : historyFailed || missingModes ? <Button size="sm" variant="flat" onPress={() => setReload(v => v + 1)}>Retry loading assistant</Button>
          : !turns.length && query ? <div role="status" className="flex min-h-full flex-col items-center justify-center gap-2 text-center text-sm text-default-500">
            <AssistantAnimation src="/admin/chat-search-empty.lottie" className="aspect-square w-36 sm:w-48">
              <Icon name="search" size={32} />
            </AssistantAnimation>
            <p>No messages match your search.</p>
          </div>
          : !turns.length && !sending && <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-4 py-2">
            <span className="grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary"><Icon name={mode} size={26} /></span>
            <h3 className={overlay ? "text-xl font-semibold tracking-tight" : "text-2xl font-semibold tracking-tight sm:text-3xl"}>What would you like to check?</h3>
            <div className={overlay ? "grid gap-2" : "grid gap-2 sm:grid-cols-3"}>{suggestions.map(item =>
              <Card data-own-tooltip key={item.id} isPressable shadow="none" isDisabled={!!operation} onPress={() => {
                if (temporary) { setQuestion(item.prompt); input.current?.focus(); }
                else chooseMode(item.id, item.prompt);
              }} className="border border-divider bg-content1 text-left data-[hover=true]:border-primary/50">
                <CardBody className={`flex-row items-center gap-3 p-3 ${overlay ? '' : 'sm:flex-col sm:items-start sm:p-4'}`}>
                  <span className="text-primary"><Icon name={item.id === 'ask' ? 'dashboard' : item.id} /></span>
                  <span className="text-sm font-medium leading-5">{overlay ? item.label : item.prompt}</span>
                </CardBody>
              </Card>)}</div>
          </div>}
        <div className="mx-auto w-full max-w-4xl space-y-7">
          {!loading && !historyFailed && more && <Button size="sm" variant="flat" isDisabled={unavailable} isLoading={operation === 'history'} onPress={earlier}>Load earlier messages</Button>}
          {!loading && !historyFailed && turns.map(turn => {
            const navigation = panelLink(turn.navigation);
            return <article key={turn._id} className="space-y-3">
              {editing?.turn._id === turn._id ? <form className="ms-auto w-full max-w-xl space-y-2 rounded-xl border border-divider p-3"
                onSubmit={event => { event.preventDefault(); saveEdit(); }}>
                <Textarea autoFocus label="Edit message" value={editing.draft} onValueChange={draft => setEditing({ turn, draft })}
                  isReadOnly={!!operation} minRows={1} maxRows={4} maxLength={3000} />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="light" isDisabled={!!operation} onPress={() => setEditing(null)}>Cancel</Button>
                  <Button size="sm" color="primary" type="submit" isLoading={operation === 'edit'}
                    isDisabled={!editing.draft.trim() || editing.draft.trim() === turn.question}>Save &amp; regenerate</Button>
                </div>
              </form> : <div className="flex items-start justify-end gap-1">
                <OutgoingBubble text={turn.question} />
                <Dropdown placement="bottom-end">
                  <DropdownTrigger><Button data-own-tooltip size="sm" isIconOnly variant="light" aria-label="Message actions" isDisabled={unavailable}><Icon name="more" /></Button></DropdownTrigger>
                  <DropdownMenu aria-label="Message actions" onAction={key => {
                    if (key === 'edit') setEditing({ turn, draft: turn.question });
                    if (key === 'delete') setRemoval(turn);
                  }}>
                    <DropdownItem key="edit" startContent={<Icon name="manage" size={15} />}>Edit message</DropdownItem>
                    <DropdownItem key="delete" color="danger" className="text-danger" startContent={<Icon name="deletions" size={15} />}>Delete exchange</DropdownItem>
                  </DropdownMenu>
                </Dropdown>
              </div>}
              {!overlay && operation === 'edit' && editing?.turn._id === turn._id
                ? <AssistantBubble><ReplyProgress /></AssistantBubble>
                : <AssistantBubble>
                <p className="whitespace-pre-wrap text-sm leading-6">{turn.answer}</p>
                {turn.networkReport && <CustomerNetworkReport key={turn.updatedAt} report={turn.networkReport} open={turn._id === freshReport} />}
                {navigation && <Button as={Link} href={navigation.href} size="sm" variant="flat" color="primary" endContent={<Icon name="expand" size={14} />} onPress={() => overlay?.onOpenChange(false)}>Open {navigation.label}</Button>}
                {!!turn.sources.length && <div role="group" aria-label="Panel sources" className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs text-default-500">Sources</span>
                  {turn.sources.flatMap(source => sourceDestinations(source, navigation)).map(({ label, href }) => href
                    ? <Link key={label} href={href} onNavigate={() => overlay?.onOpenChange(false)} data-own-tooltip title={label}
                        className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">
                        <span className="truncate">{label}</span><Icon name="expand" size={12} />
                      </Link>
                    : <Chip size="sm" variant="flat" key={label} className="max-w-full" classNames={{ content: 'truncate' }} title={label}>{label}</Chip>)}
                </div>}
                {turn.proposal && <Card shadow="none" className="max-w-prose border border-divider bg-content2/40"><CardBody className="gap-3 p-4 text-sm">
                  <h3 className="break-words font-semibold">Review {turn.proposal.field} edit · {turn.proposal.title}</h3>
                  <dl className="space-y-2"><div><dt className="text-xs text-default-500">Current at suggestion</dt><dd className="whitespace-pre-wrap break-words">{turn.proposal.before || 'Empty'}</dd></div>
                    <div><dt className="text-xs text-default-500">Proposed</dt><dd className="whitespace-pre-wrap break-words">{turn.proposal.after}</dd></div></dl>
                  {turn.proposal.appliedAt ? <Chip size="sm" color="success">Applied</Chip> : <Button className="self-start" size="sm" color="primary" isDisabled={unavailable} isLoading={operation === turn._id} onPress={() => apply(turn)}>Apply this edit</Button>}
                </CardBody></Card>}
                <time className="block text-end text-xs text-default-500" dateTime={turn.createdAt}>{new Date(turn.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</time>
              </AssistantBubble>}
            </article>;
          })}
          {sending && <div className="space-y-3">
            <OutgoingBubble text={question.trim()} />
            <AssistantBubble><ReplyProgress compact={!!overlay} /></AssistantBubble>
          </div>}
        </div>
      </div>
      <form className="shrink-0 border-t border-divider px-4 py-3 sm:px-8 sm:py-4" onSubmit={event => { event.preventDefault(); send(); }}>
        <div className="mx-auto max-w-4xl space-y-2">
          {error && <Alert color="danger" variant="flat" title={error.message} role="alert" />}
          {query ? <Button size="sm" variant="flat" isDisabled={!!operation || !!removal || !!editing} onPress={() => setSearch('')}>Back to conversation</Button> : <div className="flex items-end gap-2 rounded-2xl border border-divider bg-content2/50 p-2 focus-within:border-primary">
            <Textarea ref={input} aria-label="Message the admin assistant" placeholder="Ask a question or open a page…" variant="flat" minRows={1} maxRows={3} maxLength={3000}
              classNames={{ inputWrapper: 'min-h-10 bg-transparent shadow-none group-data-[focus=true]:bg-transparent data-[hover=true]:bg-transparent', input: 'text-base sm:text-sm' }}
              value={sending ? '' : question} isDisabled={unavailable} onValueChange={setQuestion} onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape' && overlay) { overlay.onOpenChange(false); return; }
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); send(); }
              }} />
            <Button isIconOnly color="primary" type="submit" radius="full" aria-label="Send message" title="Send message" className="shrink-0" isLoading={operation === 'send'} isDisabled={unavailable || !question.trim()}><Icon name="send" /></Button>
          </div>}
        </div>
      </form>
    </section>
  </div>;

  if (overlay) return <Modal isOpen={overlay.isOpen} onOpenChange={overlay.onOpenChange} size="md" placement="center" hideCloseButton disableAnimation
    aria-label="Quick chat" backdrop="opaque" classNames={{ wrapper: 'overflow-hidden', backdrop: 'admin-chat-backdrop', base: 'admin-chat-popup admin-ui text-foreground' }}>
    <ModalContent data-chat-float="" style={modal.style} onPointerDownCapture={modal.onHoldStart}
      onClickCapture={event => {
        if (event.detail && modal.suppressClick.current) { event.preventDefault(); event.stopPropagation(); }
      }}>
      <div className="flex shrink-0 items-center justify-end gap-1 px-3 pt-3">
        <button type="button" data-own-tooltip aria-label="Move quick chat" title="Hold anywhere to drag, or use arrow keys here" onKeyDown={modal.onKeyDown}
          className="grid size-9 shrink-0 cursor-grab place-items-center rounded-full text-default-500 hover:bg-content2/50 focus-visible:ring-2 focus-visible:ring-primary"><Icon name="move" size={16} /></button>
        <Button as={Link} href="/admin/assistant" size="sm" variant="light" isIconOnly radius="full" aria-label="Full assistant" title="Full assistant" onPress={() => overlay.onOpenChange(false)}><Icon name="expand" size={16} /></Button>
        <Button size="sm" variant="light" isIconOnly radius="full" aria-label="Close quick chat" onPress={() => overlay.onOpenChange(false)}><Icon name="close" size={16} /></Button>
      </div>
      <ModalBody className="min-h-0 gap-0 overflow-hidden p-0">{workspace}</ModalBody>
    </ModalContent>
  </Modal>;

  return <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-content1">
    <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-divider px-4 py-3 sm:px-6">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon name="ask" size={23} /></span>
      <div className="min-w-0 flex-1"><h1>Admin assistant</h1><p className="text-xs font-normal text-default-500">Private to your admin account</p></div>
      <div className="flex w-full items-center gap-2 sm:w-auto sm:flex-1 sm:max-w-md">
        <Input type="search" size="sm" variant="flat" aria-label="Search chat history" placeholder="Search chat history" startContent={<Icon name="search" size={15} />}
          className="min-w-0 flex-1" maxLength={160} value={search} isDisabled={!!operation || !!editing || !!removal}
          onValueChange={setSearch} isClearable onClear={() => setSearch('')} />
        <Button size="sm" variant="light" startContent={<Icon name="deletions" size={15} />} isDisabled={unavailable || (!turns.length && !query)}
          onPress={() => setRemoval('all')}>Clear history</Button>
      </div>
    </header>
    {workspace}
  </div>;
}
