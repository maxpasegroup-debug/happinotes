'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import type { DotLottie } from '@lottiefiles/dotlottie-react';

const Animation = dynamic(async () => {
  const { DotLottieReact, setWasmUrl } = await import('@lottiefiles/dotlottie-react');
  const wasm = new URL('@lottiefiles/dotlottie-web/dotlottie-player.wasm', import.meta.url);
  setWasmUrl(new URL(wasm.href, window.location.href).href);
  return DotLottieReact;
}, { ssr: false });

export default function AssistantAnimation({ src, className, children }: {
  src: string;
  className: string;
  children: React.ReactNode;
}) {
  const [player, setPlayer] = useState<DotLottie | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!player) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = () => {
      if (!player.isLoaded) return;
      if (motion.matches) {
        player.pause();
        player.setFrame(Math.floor(player.totalFrames / 2));
      } else player.play();
    };
    const loaded = () => { syncMotion(); setReady(true); };
    const fallback = () => setReady(false);
    player.addEventListener('load', loaded);
    player.addEventListener('loadError', fallback);
    player.addEventListener('renderError', fallback);
    motion.addEventListener('change', syncMotion);
    if (player.isLoaded) loaded();
    return () => {
      player.removeEventListener('load', loaded);
      player.removeEventListener('loadError', fallback);
      player.removeEventListener('renderError', fallback);
      motion.removeEventListener('change', syncMotion);
    };
  }, [player]);

  return <span aria-hidden="true" className={`pointer-events-none relative grid shrink-0 place-items-center ${className}`}>
    {!ready && children}
    <Animation src={src} backgroundColor="transparent" loop dotLottieRefCallback={setPlayer} className={`absolute inset-0 h-full w-full ${ready ? 'opacity-100' : 'opacity-0'}`} />
  </span>;
}
