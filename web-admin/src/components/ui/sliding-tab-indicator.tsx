'use client';

import { cn } from '@/lib/utils';
import { useLayoutEffect, useRef } from 'react';

export function SlidingTabIndicator({ className, underline = false }: {
  className: string;
  underline?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const indicator = ref.current;
    const list = indicator?.parentElement;
    if (!indicator || !list) return;

    const positionIndicator = () => {
      const tab = list.querySelector<HTMLElement>(
        ':scope > :is([aria-selected="true"], [aria-pressed="true"], [aria-current="true"])',
      );
      if (!tab) {
        indicator.hidden = true;
        return;
      }

      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = tab;
      const y = underline ? offsetTop + offsetHeight : offsetTop;
      indicator.style.transform = `translate(${offsetLeft}px, ${y}px)`;
      indicator.style.width = `${offsetWidth}px`;
      indicator.style.height = underline ? '' : `${offsetHeight}px`;
      indicator.hidden = false;
    };

    const resizeObserver = new ResizeObserver(positionIndicator);
    const observeTabs = () => {
      resizeObserver.disconnect();
      resizeObserver.observe(list);
      list.querySelectorAll(':scope > button').forEach((tab) => resizeObserver.observe(tab));
    };
    const mutationObserver = new MutationObserver((records) => {
      if (records.some(({ target, type }) => target === list && type === 'childList')) observeTabs();
      positionIndicator();
    });

    positionIndicator();
    observeTabs();
    mutationObserver.observe(list, {
      attributes: true,
      attributeFilter: ['aria-selected', 'aria-pressed', 'aria-current'],
      childList: true,
      subtree: true,
    });
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [underline]);

  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-tab-indicator=""
      hidden
      className={cn(
        'pointer-events-none absolute top-0 left-0 transition-[transform,width,height,background-color] duration-250! ease-out',
        underline && 'z-10 h-0.5 -translate-y-full',
        className,
      )}
    />
  );
}
