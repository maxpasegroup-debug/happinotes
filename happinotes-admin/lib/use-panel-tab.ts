'use client';

import { useSearchParams } from 'next/navigation';

export function usePanelTab<T extends string>(tabs: readonly T[], defaultTab: T) {
  const requested = useSearchParams().get('tab');
  const tab = tabs.find(candidate => candidate === requested) ?? defaultTab;
  function setTab(next: T) {
    if (!tabs.includes(next) || next === tab) return;
    const url = new URL(window.location.href);
    if (next === defaultTab) url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  }
  return [tab, setTab] as const;
}
