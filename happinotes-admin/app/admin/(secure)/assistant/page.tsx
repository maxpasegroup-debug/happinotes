'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Chip, Spinner, Textarea } from '@heroui/react';
import { apiRequest } from '@/lib/api';

type Mode = { id: string; label: string; prompt: string };
type Proposal = { title: string; field: 'title' | 'description' | 'language' | 'category'; before: string; after: string; appliedAt?: string };
type Turn = { _id: string; question: string; answer: string; mode: string; createdAt: string; sources: string[]; proposal?: Proposal };
type History = { turns: Turn[]; modes: Mode[]; hasMore: boolean };
const token = () => localStorage.getItem('admin_token') || '';
const problem = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.';

function AssistantIcon() {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="m10 3 2.1 6.2L18 11.5l-5.9 2.2L10 20l-2.2-6.3L2 11.5l5.8-2.3Z M19 2l.9 2.6L22.5 5.5l-2.6.9L19 9l-.9-2.6-2.6-.9 2.6-.9Z" /></svg>;
}

export default function AssistantPage() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [modes, setModes] = useState<Mode[]>([]);
  const [mode, setMode] = useState('ask');
  const [question, setQuestion] = useState('');
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [operation, setOperation] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef({ text: '', id: '' });
  const busy = useRef(false);

  useEffect(() => {
    let current = true;
    setLoading(true); setError('');
    apiRequest<History>('/admin/assistant/history', 'GET', undefined, token()).then(data => {
      if (!current) return;
      setTurns(data.turns); setModes(data.modes); setMore(data.hasMore);
      requestAnimationFrame(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; });
    }).catch(reason => { if (current) setError(problem(reason)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [reload]);

  async function perform(name: string, work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true; setOperation(name); setError('');
    try { await work(); } catch (reason) { setError(problem(reason)); }
    finally { busy.current = false; setOperation(''); }
  }
  function send() {
    const text = question.trim();
    if (!text || !modes.length) return;
    void perform('send', async () => {
      const signature = JSON.stringify([mode, text]);
      if (request.current.text !== signature) request.current = { text: signature, id: crypto.randomUUID() };
      const { turn } = await apiRequest<{ turn: Turn }>('/admin/assistant/chat', 'POST', { question: text, mode, requestId: request.current.id }, token());
      setTurns(previous => [...previous.filter(t => t._id !== turn._id), turn]); setQuestion(''); request.current.text = '';
      requestAnimationFrame(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; input.current?.focus(); });
    });
  }
  function earlier() {
    void perform('history', async () => {
      const previousHeight = log.current?.scrollHeight ?? 0;
      const data = await apiRequest<History>(`/admin/assistant/history?before=${turns[0]._id}`, 'GET', undefined, token());
      setTurns(previous => [...data.turns, ...previous]); setMore(data.hasMore);
      requestAnimationFrame(() => { if (log.current) log.current.scrollTop += log.current.scrollHeight - previousHeight; });
    });
  }
  function apply(turn: Turn) {
    void perform(turn._id, async () => {
      const result = await apiRequest<{ turn: Turn }>(`/admin/assistant/history/${turn._id}/apply`, 'POST', {}, token());
      setTurns(previous => previous.map(item => item._id === turn._id ? result.turn : item));
    });
  }
  const selected = modes.find(item => item.id === mode);
  return <main className="mx-auto w-full max-w-6xl space-y-5">
    <header className="flex items-center gap-4">
      <span className="grid h-12 w-12 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary"><AssistantIcon /></span>
      <div><h1 className="text-3xl font-semibold tracking-tight">Admin assistant</h1><p className="mt-1 text-sm text-default-500">Ask about panel records, review catalog edits, and revisit your saved conversation.</p></div>
    </header>
    <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <section aria-label="Assistant modes" className="rounded-2xl border border-divider bg-content1 p-4">
        <h2 className="mb-3 text-sm font-semibold">Modes</h2>
        <div className="flex flex-wrap gap-1.5 lg:flex-col">{modes.map(item => <Button key={item.id} size="sm" variant={mode === item.id ? 'flat' : 'light'} color={mode === item.id ? 'primary' : 'default'}
          className="justify-start" aria-pressed={mode === item.id} isDisabled={!!operation} onPress={() => { setMode(item.id); setQuestion(item.prompt); input.current?.focus(); }}>{item.label}</Button>)}</div>
      </section>
      <section className="min-w-0 overflow-hidden rounded-2xl border border-divider bg-content1" aria-label="Assistant conversation">
        <div className="flex items-center justify-between border-b border-divider px-5 py-4"><h2 className="font-semibold">Conversation</h2><span className="text-xs text-default-500">Private to your admin account</span></div>
        <div ref={log} role="region" tabIndex={0} aria-label="Saved conversation" className="h-[min(55vh,38rem)] min-h-56 space-y-6 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {loading ? <Spinner size="sm" label="Loading conversation" /> : !modes.length ? <Button size="sm" onPress={() => setReload(v => v + 1)}>Retry loading assistant</Button> : !turns.length && <div className="grid h-full place-content-center gap-2 text-center"><h3 className="text-lg font-medium">What would you like to check?</h3><p className="text-sm text-default-500">Choose a mode or ask a question about HappiNotes.</p></div>}
          {more && <Button size="sm" variant="flat" isDisabled={!!operation} isLoading={operation === 'history'} onPress={earlier}>Load earlier messages</Button>}
          {turns.map(turn => <article key={turn._id} className="space-y-3">
            <div className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary/10 px-4 py-3 text-sm">{turn.question}</div>
            <div className="space-y-2"><div className="flex items-center gap-2 text-xs font-semibold text-default-500">HappiNotes assistant <time className="font-normal" dateTime={turn.createdAt}>{new Date(turn.createdAt).toLocaleString()}</time></div>
              <p className="whitespace-pre-wrap break-words text-sm leading-6">{turn.answer}</p>
              {!!turn.sources.length && <div aria-label="Panel sources" className="flex flex-wrap gap-1">{turn.sources.map(source => <Chip size="sm" variant="flat" key={source}>{source}</Chip>)}</div>}
              {turn.proposal && <section className="space-y-2 rounded-xl border border-divider p-4 text-sm"><h3 className="font-semibold">Review {turn.proposal.field} edit · {turn.proposal.title}</h3>
                <p className="whitespace-pre-wrap break-words"><b>Current at suggestion</b> · {turn.proposal.before || 'Empty'}</p><p className="whitespace-pre-wrap break-words"><b>Proposed</b> · {turn.proposal.after}</p>
                {turn.proposal.appliedAt ? <Chip size="sm" color="success">Applied</Chip> : <Button size="sm" color="primary" isDisabled={!!operation} isLoading={operation === turn._id} onPress={() => apply(turn)}>Apply this edit</Button>}
              </section>}
            </div>
          </article>)}
        </div>
        <form className="space-y-3 border-t border-divider p-4" onSubmit={e => { e.preventDefault(); send(); }}>
          <Textarea ref={input} aria-label="Message the admin assistant" placeholder={selected?.prompt || 'Ask about the admin panel…'} minRows={2} maxRows={6} maxLength={3000}
            value={question} isDisabled={!!operation || !modes.length} onValueChange={setQuestion} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex items-center justify-between gap-2"><span role="status" className="text-xs text-default-500">{operation === 'send' ? 'Checking panel records…' : selected?.label}</span><Button size="sm" color="primary" type="submit" isLoading={operation === 'send'} isDisabled={!!operation || !question.trim() || !modes.length}>Send message</Button></div>
        </form>
      </section>
    </div>
  </main>;
}
