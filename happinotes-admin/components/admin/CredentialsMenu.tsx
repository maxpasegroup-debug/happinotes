'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Popover, PopoverContent, PopoverTrigger } from '@heroui/react';
import { apiRequest, ApiRequestError } from '@/lib/api';
import ActionIcon from './ActionIcon';

type Credential = { id: string; name: string };
const endpoint = '/admin/credentials';
const adminToken = () => localStorage.getItem('admin_token') || '';

function requestError(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) {
    if (error.status === 401 || error.status === 403) return 'Sign in as an administrator to access credentials.';
    if (error.status === 429) return 'Too many requests. Try again shortly.';
    if (error.status === 409) return 'A credential with this name already exists.';
    if (error.status === 503) return 'Credential storage is unavailable. Check the backend configuration.';
  }
  return fallback;
}

function AddCredential({ onCancel, onSaved }: { onCancel: () => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get('name') || '').trim();
    const value = String(fields.get('value') || '');
    if (!name || !value.trim()) {
      setError('Enter a name and a key.');
      return;
    }
    if (new TextEncoder().encode(value).length > 16_384) {
      setError('Enter a key up to 16 KiB.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiRequest(endpoint, 'POST', { name, value }, adminToken());
      form.reset();
      onSaved();
    } catch (cause) {
      setError(requestError(cause, 'Could not save the credential. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={submit} autoComplete="off" className="space-y-3">
    <h2 className="text-base font-semibold">Add credential</h2>
    <Input autoFocus isRequired name="name" label="Name" size="sm" maxLength={80} autoComplete="off" />
    <Input isRequired name="value" label="Key" size="sm" type="password" autoComplete="new-password" spellCheck="false"
      autoCapitalize="none" autoCorrect="off" />
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button size="sm" variant="light" onPress={onCancel} isDisabled={busy}>Cancel</Button>
      <Button size="sm" type="submit" color="primary" isLoading={busy}>Save credential</Button>
    </div>
  </form>;
}

function CredentialList({ onAdd, added }: { onAdd: () => void; added: boolean }) {
  const [credentials, setCredentials] = useState<Credential[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [copying, setCopying] = useState<string | null>(null);
  const [feedback, setFeedback] = useState(added ? 'Credential added.' : '');

  useEffect(() => {
    let current = true;
    apiRequest<{credentials: Credential[]}>(endpoint, 'GET', undefined, adminToken())
      .then(data => { if (current) setCredentials(data.credentials); })
      .catch(cause => { if (current) setLoadError(requestError(cause, 'Could not load credentials.')); });
    return () => { current = false; };
  }, [attempt]);

  async function copy(credential: Credential) {
    if (copying) return;
    if (!navigator.clipboard) {
      setFeedback('Clipboard access requires HTTPS or localhost.');
      return;
    }
    setCopying(credential.id);
    setFeedback('');
    try {
      const value = apiRequest<{value: string}>(`${endpoint}/${encodeURIComponent(credential.id)}/copy`, 'POST', undefined, adminToken())
        .then(data => {
          if (typeof data.value !== 'string' || !data.value) throw new Error('Empty credential.');
          return data.value;
        });
      // Start the write during the click so browsers retain clipboard authorization while fetching.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        const text = value.then(key => new Blob([key], { type: 'text/plain' }));
        await Promise.all([text, navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])]);
      } else {
        await navigator.clipboard.writeText(await value);
      }
      setFeedback(`${credential.name} copied.`);
    } catch (cause) {
      setFeedback(requestError(cause, 'Could not copy the key. Check clipboard access and try again.'));
    } finally {
      setCopying(null);
    }
  }

  return <>
    <h2 className="text-base font-semibold">Credentials</h2>
    {loadError ? <div className="flex items-center justify-between gap-2"><p role="alert" className="text-sm text-danger">{loadError}</p>
      <Button size="sm" variant="light" onPress={() => { setLoadError(''); setAttempt(value => value + 1); }}>Retry</Button></div>
      : credentials === null ? <p role="status" className="text-sm text-default-500">Loading credentials…</p>
      : credentials.length === 0 ? <p className="text-sm text-default-500">No saved credentials.</p>
      : <ul aria-label="Saved credentials" className="max-h-[40dvh] divide-y divide-divider overflow-y-auto">
        {credentials.map(credential => <li key={credential.id} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0 break-words text-sm font-medium">{credential.name}</span>
          <Button size="sm" variant="flat" className="shrink-0" aria-label={`Copy ${credential.name}`}
            isDisabled={copying !== null} isLoading={copying === credential.id} onPress={() => copy(credential)}>Copy</Button>
        </li>)}
      </ul>}
    {feedback && <p role="status" className="text-sm text-default-600">{feedback}</p>}
    <Button size="sm" variant="flat" color="primary" startContent={<ActionIcon name="add" />} onPress={onAdd}>Add credential</Button>
  </>;
}

export default function CredentialsMenu() {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);

  return <Popover placement="bottom-end" isOpen={open} onOpenChange={next => {
    setOpen(next);
    setAdding(false);
    setAdded(false);
  }}>
    <PopoverTrigger>
      <Button isIconOnly data-own-tooltip variant="light" size="sm" aria-label="Credentials" title="Credentials" className="shrink-0 text-primary">
        <ActionIcon name="key" />
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label="Credentials" className="admin-ui w-80 max-w-[calc(100vw-1.5rem)] items-stretch gap-3 p-4 text-foreground">
      {open && (adding
        ? <AddCredential onCancel={() => setAdding(false)} onSaved={() => { setAdded(true); setAdding(false); }} />
        : <CredentialList added={added} onAdd={() => { setAdded(false); setAdding(true); }} />)}
    </PopoverContent>
  </Popover>;
}
