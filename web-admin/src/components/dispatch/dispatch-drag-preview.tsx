import { Package, Route, Sparkles } from 'lucide-react';
import { createPortal } from 'react-dom';

export function DispatchDragPreview({
  x,
  y,
  color,
  label,
  kind = 'order',
  overAssistant = false,
}: {
  x: number;
  y: number;
  color: string;
  label: string;
  kind?: 'order' | 'route';
  overAssistant?: boolean;
}) {
  const Icon = kind === 'route' ? Route : Package;
  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-[100] grid size-0 place-items-center"
      style={{ left: x, top: y }}
    >
      <span
        className={`absolute bottom-3 flex max-w-60 items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums shadow-lg transition-colors duration-100 ${
          overAssistant
            ? 'bg-teal-50 text-teal-950 ring-2 ring-teal-600'
            : 'bg-white text-slate-950 ring-1 ring-slate-200'
        }`}
      >
        <Icon size={14} className="shrink-0" style={{ color }} />
        <span className="truncate">{label}</span>
        {overAssistant && <Sparkles size={13} className="shrink-0 text-teal-700" />}
      </span>
      <span
        className="absolute size-3 rounded-full border-2 border-white shadow-md"
        style={{ backgroundColor: overAssistant ? '#0d9488' : color }}
      />
    </div>,
    document.body,
  );
}
