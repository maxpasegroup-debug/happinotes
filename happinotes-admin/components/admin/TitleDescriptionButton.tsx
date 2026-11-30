'use client';

import { Button } from '@heroui/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { apiRequest } from '@/lib/api';

type Props = {
  kind: 'bite' | 'lifebook';
  title: string;
  language: string;
  description: string;
  disabled: boolean;
  onUse: (text: string) => void;
};

export default function TitleDescriptionButton({ kind, title, language, description, disabled, onUse }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const activeRequest = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    setBusy(false);
    setError('');
    // Ignore late results after edits, saving, or leaving the form.
    return () => { activeRequest.current = null; };
  }, [kind, title, language, description, disabled]);

  async function generate() {
    if (activeRequest.current || disabled || !title.trim()) return;
    const request = Symbol();
    activeRequest.current = request;
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest<{ description: string }>('/admin/assistant/title-description', 'POST',
        { kind, title: title.trim(), language }, localStorage.getItem('admin_token') || '');
      if (activeRequest.current === request) onUse(result.description);
    } catch (reason) {
      if (activeRequest.current === request) setError(reason instanceof Error ? reason.message : 'Could not generate a description. Try again.');
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setBusy(false);
      }
    }
  }

  return <div className="space-y-1">
    <Button type="button" size="sm" variant="flat" color="primary" isLoading={busy} isDisabled={busy || disabled || !title.trim()}
      title={title.trim() ? 'Generate a description from the title' : 'Enter a title first'} onPress={generate}>
      {busy ? 'Generating…' : 'Generate with AI'}
    </Button>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
  </div>;
}
