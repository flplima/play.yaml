/**
 * touchHold.ts: drags that share a scrolling timeline with the finger.
 * A mouse drags at once; a finger must hold still for a moment first, so a
 * swipe still scrolls the timeline. Once the hold fires, the page's scroll is
 * blocked for the rest of that touch.
 */
import { useEffect, useRef } from 'react';

/** How long a finger holds still before a drag starts. */
export const HOLD_MS = 350;
/** How far (px) a finger may wander during the hold. */
export const HOLD_SLOP = 8;
/** How far (px) a mouse moves before a press becomes a drag. */
export const DRAG_SLOP = 4;

/**
 * Block the browser's touch scrolling on `ref` while `active()` says a drag
 * is on. Needs a non-passive listener, which React's onTouchMove isn't.
 */
export function useBlockTouchScroll(ref: React.RefObject<HTMLElement | null>, active: () => boolean): void {
  const check = useRef(active);
  check.current = active;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (check.current() && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, [ref]);
}
