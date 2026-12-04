'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Accordion, AccordionItem, type AccordionProps, Alert, Button, Card, CardBody, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Skeleton } from '@heroui/react';
import { apiRequest, ApiRequestError } from '@/lib/api';
import AdminModal from './AdminModal';
import ActionIcon from './ActionIcon';

const devices = {
  phoneScreenshots: 'Phone',
  sevenInchScreenshots: '7-inch tablet',
  tenInchScreenshots: '10-inch tablet',
  tvScreenshots: 'Android TV',
  wearScreenshots: 'Wear OS',
};

type DeviceType = keyof typeof devices;
type StoreImage = { id: string; url: string };
type Listing = {
  languages: string[];
  language: string | null;
  groups: { type: DeviceType; images: StoreImage[]; error?: string }[];
};

const screenshotLimit = 8;
const screenshotActions = {
  add: { label: 'Add', method: 'POST', result: 'upload' },
  replace: { label: 'Replace', method: 'PUT', result: 'replacement' },
  delete: { label: 'Delete', method: 'DELETE', result: 'deletion' },
} as const;
type Change = { type: DeviceType; language: string; label: string } & (
  { kind: 'add' } | { kind: 'replace' | 'delete'; image: StoreImage }
);
type Notice = { color: 'success' | 'warning'; title: string; description?: string };

function ScreenshotGroupsSkeleton() {
  return <div role="status">
    <span className="sr-only">Loading screenshots…</span>
    <div aria-hidden="true" className="divide-y divide-divider rounded-xl border border-divider motion-reduce:[&_*::before]:animate-none">
      {Object.values(devices).map(device => <div key={device} className="flex items-center justify-between px-4 py-3">
        <div className="flex h-11 flex-col justify-center gap-2">
          <Skeleton className="h-4 rounded-md" style={{ width: `${device.length}ch` }} />
          <Skeleton className="h-3 w-28 rounded-md" />
        </div>
        <Skeleton className="size-4 rounded-md" />
      </div>)}
    </div>
  </div>;
}

function Preview({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  return <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} in a new tab`}
    className="relative flex h-60 items-center justify-center overflow-hidden rounded-xl bg-content2/60 focus-visible:outline-primary sm:h-72">
    {failed ? <span className="p-4 text-sm underline">Open original screenshot</span> :
      <Image src={url} alt={label} fill unoptimized className="object-contain" onError={() => setFailed(true)} />}
  </a>;
}

function ScreenshotDialog({ change, app, token, onClose, onFinish }: {
  change: Change;
  app: { packageName: string; appName: string };
  token: string;
  onClose: () => void;
  onFinish: (notice: Notice) => void;
}) {
  const replacing = change.kind === 'replace';
  const uploading = change.kind !== 'delete';
  const action = screenshotActions[change.kind];
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function selectFile(next?: File) {
    if (!next) return;
    if (!['image/png', 'image/jpeg'].includes(next.type) || next.size === 0 || next.size > 8 * 1024 * 1024) {
      setError('Choose a JPEG or PNG image up to 8 MiB.');
      setFile(null);
      setPreview('');
      return;
    }
    setError('');
    setFile(next);
    setPreview(URL.createObjectURL(next));
  }

  async function submit() {
    if (submitting.current || (uploading && !file)) return;
    submitting.current = true;
    setSaving(true);
    setError('');
    const path = [change.language, change.type];
    if (change.kind !== 'add') path.push(change.image.id);
    const endpoint = `/admin/google-play/apps/${encodeURIComponent(app.packageName)}/screenshots/${path.map(encodeURIComponent).join('/')}`;
    try {
      let body: FormData | undefined;
      if (file) {
        body = new FormData();
        body.append('image', file);
      }
      const result = await apiRequest<{ success: boolean }>(endpoint, action.method, body, token);
      if (!result?.success) throw new Error('The server returned no confirmation.');
      onFinish({ color: 'success', title: `Google Play accepted the screenshot ${action.result}.` });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'The request could not be completed.';
      if (cause instanceof ApiRequestError && cause.status >= 400 && cause.status < 500 && ![404, 408, 409].includes(cause.status)) {
        setError(message);
      } else {
        onFinish({ color: 'warning', title: 'Check the refreshed screenshots before trying again.', description: message });
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return <AdminModal isOpen size="lg" backdrop="blur" scrollBehavior="inside" isDismissable={!saving}
    isKeyboardDismissDisabled={saving} hideCloseButton={saving} onClose={() => { if (!submitting.current) onClose(); }}
    classNames={{ base: 'admin-ui border border-divider bg-content1 text-foreground' }}>
    <ModalContent>
      <ModalHeader>{action.label} screenshot</ModalHeader>
      <ModalBody>
        <div>
          <p className="text-sm font-semibold">{change.label} · {change.language}</p>
          <p className="break-all text-sm text-default-600">{app.appName !== app.packageName && `${app.appName} · `}{app.packageName}</p>
        </div>
        {(change.kind !== 'add' || preview) && <div className={replacing && preview ? 'grid grid-cols-2 gap-3' : ''}>
          {change.kind !== 'add' && <figure><Image src={change.image.url} alt={change.label} width={300} height={200} unoptimized
            className="h-40 w-full rounded-lg bg-content2/60 object-contain" />
            {replacing && <figcaption className="mt-1 text-xs text-default-600">Current screenshot</figcaption>}
          </figure>}
          {preview && <figure><Image key={preview} unoptimized src={preview} alt={replacing ? 'Replacement screenshot preview' : 'New screenshot preview'} width={300} height={200}
            className="h-40 w-full rounded-lg bg-content2/60 object-contain" onError={() => {
              setFile(null); setPreview(''); setError('This image could not be opened. Choose a valid JPEG or PNG.');
            }} />
            {replacing && <figcaption className="mt-1 text-xs text-default-600">Replacement</figcaption>}
          </figure>}
        </div>}
        {uploading ? <>
          <label className="text-sm font-medium">{replacing ? 'Replacement image' : 'New image'}
            <input type="file" accept="image/png,image/jpeg" disabled={saving} onChange={event => selectFile(event.target.files?.[0])}
              className="mt-2 block w-full rounded-lg border border-divider p-2 text-sm file:mr-3 file:rounded-md file:bg-content2 file:px-3 file:py-1" />
          </label>
          <p className="text-sm text-default-600">Choose a JPEG or PNG up to 8 MiB.{replacing && ' Google Play adds the replacement at the end of this device’s screenshot list.'}</p>
        </> : <p className="text-sm text-default-600">Delete this screenshot from the {change.language} store listing on Google Play?</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </ModalBody>
      <ModalFooter>
        <Button autoFocus variant="flat" isDisabled={saving} onPress={onClose}>Cancel</Button>
        <Button color={uploading ? 'primary' : 'danger'} isLoading={saving} isDisabled={saving || (uploading && !file)} onPress={submit}>
          {action.label} screenshot
        </Button>
      </ModalFooter>
    </ModalContent>
  </AdminModal>;
}

export default function PlayStoreScreenshots({ apps, selected, onSelect, token, refreshedAt }: {
  apps: { packageName: string; appName: string }[];
  selected: string;
  onSelect: (value: string) => void;
  token: string;
  refreshedAt?: string;
}) {
  const [language, setLanguage] = useState('');
  const [expandedDevices, setExpandedDevices] = useState<AccordionProps['selectedKeys']>([]);
  const [attempt, setAttempt] = useState(0);
  const [listing, setListing] = useState<Listing | null>(null);
  const [finished, setFinished] = useState('');
  const [error, setError] = useState('');
  const [change, setChange] = useState<Change | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const request = JSON.stringify([selected, language, attempt, refreshedAt]);
  const loading = finished !== request;

  useEffect(() => {
    if (!selected) return;
    let current = true;
    const query = language ? '?' + new URLSearchParams({ language }) : '';
    apiRequest<Listing>(`/admin/google-play/apps/${encodeURIComponent(selected)}/screenshots${query}`, 'GET', undefined, token)
      .then(data => {
        if (current) { setListing(data); setError(''); }
      })
      .catch(cause => {
        if (current) setError(cause instanceof Error ? cause.message : 'Google Play screenshots could not be loaded.');
      })
      .finally(() => { if (current) setFinished(request); });
    return () => { current = false; };
  }, [selected, language, token, request]);

  const groups = listing?.groups ?? [];
  const activeLanguage = language || listing?.language;
  const app = apps.find(item => item.packageName === selected);
  const retry = <Button size="sm" variant="flat" onPress={() => setAttempt(value => value + 1)}>Retry</Button>;

  return <Card shadow="none" className="border border-divider">
    <CardBody className="gap-5 p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Store listing screenshots</h2>
      <div className="flex flex-wrap gap-3">
        <Select label="Application" selectedKeys={selected ? [selected] : []} disallowEmptySelection className="sm:max-w-sm"
          onSelectionChange={keys => onSelect(String(Array.from(keys)[0]))}>
          {apps.map(app => <SelectItem key={app.packageName} textValue={app.appName}>{app.appName} · {app.packageName}</SelectItem>)}
        </Select>
        {Boolean(listing?.languages.length) && <Select label="Listing language" className="sm:max-w-xs" disallowEmptySelection
          selectedKeys={activeLanguage ? [activeLanguage] : []} onSelectionChange={keys => {
            const next = String(Array.from(keys)[0]);
            if (next !== activeLanguage) setExpandedDevices([]);
            setLanguage(next);
            setNotice(null);
          }}>
          {listing!.languages.map(locale => <SelectItem key={locale}>{locale}</SelectItem>)}
        </Select>}
      </div>
      {notice && <Alert color={notice.color} title={notice.title} description={notice.description} onClose={() => setNotice(null)} />}
      {loading ? <ScreenshotGroupsSkeleton />
        : error ? <Alert color="warning" title="Screenshots unavailable" description={error} endContent={retry} />
        : groups.length ? <Accordion aria-label="Screenshot device groups" variant="bordered" selectionMode="single"
          selectedKeys={expandedDevices} onSelectionChange={setExpandedDevices}
          className="rounded-xl border border-divider px-0 shadow-none"
          itemClasses={{ trigger: 'px-4 py-3', title: 'text-base font-semibold', subtitle: 'text-sm text-default-600', content: 'space-y-3 px-4 pb-4 pt-0' }}>
          {groups.map(group => {
            const device = devices[group.type];
            const count = group.error ? 'Count unavailable' : `${group.images.length} of ${screenshotLimit} screenshots`;
            return <AccordionItem key={group.type} HeadingComponent="h3" title={device} subtitle={count} aria-label={`${device}, ${count}`}>
              <Button size="sm" color="primary" variant="flat" startContent={<ActionIcon name="add" />}
                aria-label={`Add screenshot for ${device}`}
                isDisabled={!listing?.language || Boolean(group.error) || group.images.length >= screenshotLimit}
                onPress={() => {
                  if (listing?.language) {
                    setNotice(null);
                    setChange({ kind: 'add', type: group.type, language: listing.language, label: device });
                  }
                }}>Add screenshot</Button>
              {group.error ? <div className="space-y-2"><p className="text-sm text-default-600">{group.error}</p>{retry}</div> :
                group.images.length > 0 && <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
                  {group.images.map((image, i) => {
                    const label = `${device} screenshot ${i + 1}`;
                    const choose = (kind: 'replace' | 'delete') => {
                      if (listing?.language && image.id) {
                        setChange({ kind, image, type: group.type, language: listing.language, label });
                        setNotice(null);
                      }
                    };
                    return <div key={image.id || image.url} className="min-w-0 space-y-2">
                      <Preview key={image.url} url={image.url} label={label} />
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="flat" startContent={<ActionIcon name="edit" />} aria-label={`Replace ${label}`}
                          isDisabled={!image.id} onPress={() => choose('replace')}>Replace</Button>
                        <Button size="sm" variant="light" color="danger" startContent={<ActionIcon name="delete" />} aria-label={`Delete ${label}`}
                          isDisabled={!image.id} onPress={() => choose('delete')}>Delete</Button>
                      </div>
                    </div>;
                  })}
                </div>}
            </AccordionItem>;
          })}
        </Accordion> : <p role="status" className="text-sm text-default-600">{listing?.language
          ? `Google Play returned no screenshots for ${listing.language}.` : 'Google Play returned no store listings for this app.'}</p>}
    </CardBody>
    {change && app && <ScreenshotDialog change={change} app={app} token={token} onClose={() => setChange(null)}
      onFinish={message => {
        setLanguage(change.language);
        setChange(null);
        setNotice(message);
        setAttempt(value => value + 1);
      }} />}
  </Card>;
}
