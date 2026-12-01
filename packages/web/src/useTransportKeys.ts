import { useEffect, useRef } from 'react';
import { keyBelongsToTarget } from './transport';

export interface TransportKeys {
  /** Space. */
  toggle: () => void;
  /** Shift+Space. */
  restart: () => void;
  /** Left and Right: one bar back or forward. */
  step: (delta: -1 | 1) => void;
}

/**
 * Space, Shift+Space and the arrows run the transport, anywhere in the page
 * except where the key already means something: the editor and any field,
 * menu, slider or tab. Space is also swallowed on keyup, or a focused button
 * would click itself.
 */
export function useTransportKeys(keys: TransportKeys): void {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const mine = (e: KeyboardEvent, arrow = false) =>
      !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing && !keyBelongsToTarget(e.target, arrow);
    const onKeyDown = (e: KeyboardEvent) => {
      const arrow = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      if (!mine(e, arrow)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (e.shiftKey) latest.current.restart();
        else latest.current.toggle();
      } else if (arrow && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation(); // before a focused tab or radio group moves itself
        latest.current.step(e.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && mine(e)) e.preventDefault();
    };
    // Capture: ahead of a focused button, tab or radio's own key handling.
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);
}
