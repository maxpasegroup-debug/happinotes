'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@heroui/react';
import { mediaUrl, uploadMultipart } from '@/lib/api';

async function thumbnailBytes(file?: File | null, url?: string) {
  let blob: Blob;
  if (file) blob = file;
  else {
    const src = mediaUrl(url);
    if (!src) throw new Error('Choose a thumbnail first.');
    const response = await fetch(src, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('The saved cover could not be loaded. Select a local image to try again.');
    blob = await response.blob();
  }
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The browser could not prepare this thumbnail.');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not read the thumbnail.')), 'image/jpeg', 0.85));
  } finally { bitmap.close(); }
}

export default function ThumbnailDescription({ file, url, title, disabled, onUse }: {
  file?: File | null; url?: string; title: string; disabled?: boolean; onUse: (description: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    setDraft(''); setError(''); setBusy(false);
    const invalidate = () => { generation.current += 1; };
    return invalidate;
  }, [file, url, title]);
  async function generate() {
    const attempt = ++generation.current;
    setBusy(true); setDraft(''); setError('');
    try {
      const body = new FormData();
      body.append('thumbnail', await thumbnailBytes(file, url), 'cover.jpg');
      body.append('title', title);
      if (generation.current !== attempt) return;
      const result = await uploadMultipart<{ description: string }>('/admin/assistant/thumbnail', body, localStorage.getItem('admin_token') || '');
      if (generation.current === attempt) setDraft(result.description);
    } catch (reason) {
      if (generation.current === attempt) setError(reason instanceof Error ? reason.message : 'Could not analyze the thumbnail.');
    } finally { if (generation.current === attempt) setBusy(false); }
  }
  return <div className="space-y-2">
    <Button type="button" size="sm" variant="flat" color="primary" isDisabled={disabled || busy || (!file && !url)} isLoading={busy} onPress={() => void generate()}>Generate description from thumbnail</Button>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {draft && <div className="space-y-2 rounded-xl border border-divider bg-content2 p-3"><p className="text-sm leading-6">{draft}</p><Button type="button" size="sm" isDisabled={disabled} onPress={() => { onUse(draft); setDraft(''); }}>Use this description</Button></div>}
  </div>;
}
