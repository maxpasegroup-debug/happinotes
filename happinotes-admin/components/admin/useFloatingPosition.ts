'use client';

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

type Position = { x: number; y: number };
const corner = { x: 1, y: 1 };
const fraction = (value: number, range: number) => Math.min(1, Math.max(0, value / Math.max(1, range)));

function offset(rect: DOMRect, dx: number, dy: number) {
  return { x: fraction(rect.left + dx, document.documentElement.getBoundingClientRect().width - rect.width),
    y: fraction(rect.top + dy, window.innerHeight - rect.height) };
}

export function useFloatingPosition(key: string, fallback: Position = corner) {
  const [saved, setSaved] = useState<Position>();
  const [preview, setPreview] = useState<Position>();
  const cleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => {
    const restore = () => {
      try {
        const point = JSON.parse(localStorage.getItem(key) || 'null');
        if (point && [point.x, point.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) setSaved(point);
      } catch { /* Position is optional when storage is unavailable. */ }
    };
    const frame = requestAnimationFrame(restore);
    return () => { cancelAnimationFrame(frame); cleanup.current?.(); };
  }, [key]);

  function save(point: Position) {
    setSaved(point);
    try { localStorage.setItem(key, JSON.stringify(point)); } catch { /* Keep the position for this visit. */ }
  }

  function start(event: ReactPointerEvent<HTMLElement>, hold: boolean) {
    if (!event.isPrimary || event.button !== 0) return;
    const surface = event.currentTarget;
    // Portaled dropdowns can bubble React events through the dialog.
    if (!surface.contains(event.target as Node)) return;
    cleanup.current?.();
    const { pointerId, clientX, clientY } = event;
    const rect = surface.getBoundingClientRect();
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    let active = !hold;
    let moved = false;
    suppressClick.current = false;

    function capture() {
      active = true;
      surface.setPointerCapture(pointerId);
      if (hold) {
        surface.dataset.dragging = 'true';
        window.getSelection()?.removeAllRanges();
      }
    }
    const timer = hold ? window.setTimeout(capture, 350) : undefined;
    if (!hold) capture();

    function finish() {
      window.clearTimeout(timer);
      listeners.abort();
      if (surface.hasPointerCapture(pointerId)) surface.releasePointerCapture(pointerId);
      delete surface.dataset.dragging;
      cleanup.current = null;
    }
    function cancel() {
      finish();
      setPreview(undefined);
    }
    cleanup.current = finish;
    window.addEventListener('pointermove', e => {
      if (e.pointerId !== pointerId) return;
      const dx = e.clientX - clientX, dy = e.clientY - clientY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!active) { cancel(); return; }
      moved = true;
      setPreview(offset(rect, dx, dy));
    }, options);
    window.addEventListener('pointerup', e => {
      if (e.pointerId !== pointerId) return;
      suppressClick.current = moved || (hold && active);
      if (moved) save(offset(rect, e.clientX - clientX, e.clientY - clientY));
      cancel();
    }, options);
    window.addEventListener('pointercancel', e => { if (e.pointerId === pointerId) cancel(); }, options);
    window.addEventListener('blur', cancel, { signal: listeners.signal });
    if (hold) {
      surface.addEventListener('touchmove', e => { if (active && e.cancelable) e.preventDefault(); }, { ...options, passive: false });
      surface.addEventListener('contextmenu', e => { if (active) e.preventDefault(); }, options);
      surface.addEventListener('dragstart', e => e.preventDefault(), options);
    }
  }
  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const delta: Record<string, [number, number]> = { ArrowUp: [0, -24], ArrowDown: [0, 24], ArrowLeft: [-24, 0], ArrowRight: [24, 0] };
    const step = delta[e.key];
    const rect = e.currentTarget.closest('[data-chat-float]')?.getBoundingClientRect();
    if (step && rect) { e.preventDefault(); save(offset(rect, ...step)); }
  }
  const position = preview ?? saved ?? fallback;
  return { position, style: { '--chat-x': position.x, '--chat-y': position.y } as CSSProperties, suppressClick, onKeyDown,
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => start(e, false),
    onHoldStart: (e: ReactPointerEvent<HTMLElement>) => start(e, true) };
}
