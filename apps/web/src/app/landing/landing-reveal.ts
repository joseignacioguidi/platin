import { afterNextRender, DestroyRef, inject, signal, type Signal } from '@angular/core';

/** Time between one message and the next as they come in. */
export const MESSAGE_STAGGER_MS = 650;

/**
 * Where the messages of a sample conversation stand: `still` shows them all (prerender, no
 * JavaScript, reduced motion or the conversation already on screen at hydration); `waiting` hides
 * them until the conversation scrolls into view; `in` plays them in, one after the other, once.
 */
export type ChatReveal = 'still' | 'waiting' | 'in';

/** Styles for `msg-waiting` / `msg-in`, shared by every component that plays a conversation. */
export const REVEAL_STYLES = `
  .msg-waiting {
    opacity: 0;
  }
  .msg-in {
    animation: pl-msg-in 0.45s both cubic-bezier(0.2, 1.2, 0.4, 1);
  }
  @keyframes pl-msg-in {
    from {
      opacity: 0;
      transform: translateY(14px) scale(0.96);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .msg-waiting {
      opacity: 1;
    }
    .msg-in {
      animation: none;
    }
  }
`;

/**
 * LAN-03 and LAN-04: the messages come in the first time the conversation is seen, once. A
 * conversation in a hidden tab waits until its tab is shown: the observer only sees it then.
 * Call it in an injection context; `element` is read after the first render.
 */
export function messageReveal(element: () => HTMLElement): Signal<ChatReveal> {
  const reveal = signal<ChatReveal>('still');
  const destroyRef = inject(DestroyRef);
  afterNextRender(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const target = element();
    // Visible and already on screen (or above it) when it hydrates: hiding it now would only
    // flicker. A hidden one (no boxes) always waits.
    const visible = target.getClientRects().length > 0;
    if (visible && target.getBoundingClientRect().top < innerHeight) return;
    reveal.set('waiting');
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        reveal.set('in');
      },
      { threshold: 0.35 },
    );
    observer.observe(target);
    destroyRef.onDestroy(() => observer.disconnect());
  });
  return reveal.asReadonly();
}
