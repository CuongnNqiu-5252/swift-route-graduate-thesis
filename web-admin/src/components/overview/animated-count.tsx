import { useEffect, useRef, useState } from 'react';

const durationMs = 560;

export function AnimatedCount({ value, number }: { value: number; number: Intl.NumberFormat }) {
  const current = useRef(0);
  const [displayed, setDisplayed] = useState(0);

  useEffect(() => {
    const from = current.current;
    if (from === value) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const start = performance.now();
    let frame = window.requestAnimationFrame(update);

    function update(now: number) {
      const elapsed = Math.max(0, now - start);
      const progress = motion.matches ? 1 : Math.min(elapsed / durationMs, 1);
      const eased = 1 - (1 - progress) ** 3;
      current.current = Math.round(from + (value - from) * eased);
      setDisplayed(current.current);

      if (progress < 1) frame = window.requestAnimationFrame(update);
    }

    return () => window.cancelAnimationFrame(frame);
  }, [value]);

  return (
    <>
      <span className="sr-only motion-reduce:not-sr-only">{number.format(value)}</span>
      <span aria-hidden="true" className="motion-reduce:hidden">{number.format(displayed)}</span>
    </>
  );
}
