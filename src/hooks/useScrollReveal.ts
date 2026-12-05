import * as React from 'react';

/**
 * Reveal-on-scroll for floating quick actions.
 *
 * Render a zero-height sentinel after the page header/controls, then
 * place the floating UI anywhere (it's position:fixed). `visible`
 * flips to true once the sentinel has scrolled out of the viewport
 * upward, so the floating element only appears when the header is gone.
 */
export function useScrollReveal<T extends HTMLElement>() {
  const sentinelRef = React.useRef<T>(null);
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { sentinelRef, visible };
}