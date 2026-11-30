'use client';

import { useFloatingPosition } from './useFloatingPosition';
import dynamic from 'next/dynamic';
import { useRef, useState } from 'react';
import AssistantAnimation from './AssistantAnimation';

const AssistantConversation = dynamic(() => import('./AssistantConversation'));

export default function QuickChat() {
  const [visible, setVisible] = useState(false);
  const hoverSound = useRef<HTMLAudioElement>(null);
  const launcher = useFloatingPosition('happinotes.quick-chat.launcher');

  return <>
    <audio ref={hoverSound} src="/admin/quick-chat-hover.mp3" preload="none" hidden />
    <button type="button" aria-label="Open quick chat" title="Open quick chat · drag or use arrow keys to move" aria-haspopup="dialog" aria-controls="admin-quick-chat" aria-expanded={visible}
      data-chat-float="" style={launcher.style} onPointerDown={launcher.onPointerDown} onKeyDown={launcher.onKeyDown}
      onPointerEnter={event => {
        const sound = hoverSound.current;
        if (!sound || visible || event.pointerType === 'touch' || event.buttons !== 0) return;
        sound.currentTime = 0;
        // Browsers can block hover audio until the first user interaction.
        void sound.play().catch(() => {});
      }}
      onClick={event => { if (!event.detail || !launcher.suppressClick.current) setVisible(true); }}
      className="admin-chat-launcher z-30 grid touch-none select-none cursor-grab active:cursor-grabbing place-items-center overflow-hidden rounded-full border-0 bg-transparent text-primary outline-none  focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transform-none motion-reduce:transition-none">
      <AssistantAnimation src="/admin/quick-chat.lottie" className="h-full w-full">
        <svg className="size-1/2" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M20 11.5a8 8 0 0 1-8 8H9l-5 2 1.2-4.6A8 8 0 1 1 20 11.5Z"/><path d="M8.5 11.5h7"/></svg>
      </AssistantAnimation>
    </button>
    {visible && <AssistantConversation overlay={{ isOpen: visible, onOpenChange: setVisible, anchor: launcher.position }} />}
  </>;
}
