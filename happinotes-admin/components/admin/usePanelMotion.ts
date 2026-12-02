'use client';

import { useLayoutEffect, useRef } from 'react';

// Animate the existing surface so a switch preserves focus, scroll and live widgets.
export function usePanelMotion<T extends HTMLElement>(selection: string | boolean) {
  const region = useRef<T>(null);
  const previous = useRef(selection);
  useLayoutEffect(() => {
    if (previous.current === selection) return;
    previous.current = selection;
    const element = region.current;
    if (!element?.animate) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (preference.matches) return;

    const animation = element.animate([
      { opacity: 0.65, translate: '0 5px' },
      { opacity: 1, translate: '0 0' },
    ], { duration: 200, easing: 'cubic-bezier(.2,.75,.25,1)' });
    const cancel = () => animation.cancel();
    preference.addEventListener('change', cancel);
    return () => {
      preference.removeEventListener('change', cancel);
      cancel();
    };
  }, [selection]);
  return region;
}
