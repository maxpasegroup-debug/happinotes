'use client';

import { useId, useState } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@heroui/react';
import { accentPalette, fontFamilies, fontSizes, originalAppearance, type AppearancePreferences } from '@/lib/admin-appearance';
import { useAdminAppearance } from './AdminProvider';

export default function QuickSettings() {
  const [open, setOpen] = useState(false);
  const group = useId();
  const { preferences, customize, mode } = useAdminAppearance();
  const accent = accentPalette.find(color => color.id === preferences.accent) ?? accentPalette[0];
  return <>
    <Button data-own-tooltip variant="light" size="sm" aria-label="Quick settings" title="Quick settings" aria-haspopup="dialog"
      onPress={() => setOpen(true)} className="min-w-9 px-2 text-primary">
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <path d="M3 6h7m5 0h6M3 12h2m5 0h11M3 18h11m5 0h2" /><circle cx="12.5" cy="6" r="2.5"/><circle cx="7.5" cy="12" r="2.5"/><circle cx="16.5" cy="18" r="2.5"/>
      </svg><span className="hidden xl:inline">Quick settings</span>
    </Button>
    <Modal isOpen={open} onOpenChange={setOpen} placement="center" size="md" scrollBehavior="inside" classNames={{ base: 'admin-ui admin-settings' }}>
      <ModalContent>
        <ModalHeader>Quick settings</ModalHeader>
        <ModalBody className="gap-5">
          <div className="admin-type-options">
            <label>Font family
              <select value={preferences.font} onChange={event => customize({ ...preferences, font: event.target.value as AppearancePreferences['font'] })}>
                {fontFamilies.map(font => <option key={font}>{font}</option>)}
              </select>
            </label>
            <label>Font size
              <select value={preferences.size} onChange={event => customize({ ...preferences, size: event.target.value as AppearancePreferences['size'] })}>
                {Object.entries(fontSizes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          </div>
          <fieldset>
            <legend className="text-sm font-semibold">Accent color</legend>
            <p className="mb-3 text-sm text-default-500">{accent.name}</p>
            <div className="admin-swatches">
              {accentPalette.map(color => <label key={color.id} data-own-tooltip title={color.name}>
                <input data-own-tooltip type="radio" name={group} aria-label={color.name} checked={preferences.accent === color.id}
                  value={color.id} onChange={() => customize({ ...preferences, accent: color.id })} />
                <span aria-hidden="true" style={{ backgroundColor: `hsl(${color[mode]})` }}>{color.id === accent.id && '✓'}</span>
              </label>)}
            </div>
          </fieldset>
        </ModalBody>
        <ModalFooter>
          <Button variant="light" onPress={() => customize(originalAppearance)}>Restore defaults</Button>
          <Button color="primary" onPress={() => setOpen(false)}>Done</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  </>;
}
