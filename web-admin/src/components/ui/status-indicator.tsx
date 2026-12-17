import { cn } from '@/lib/utils';

export type StatusTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

const DOT_CLASS: Record<StatusTone, string> = {
  success: 'bg-emerald-600',
  info: 'bg-blue-600',
  warning: 'bg-amber-500',
  danger: 'bg-rose-600',
  neutral: 'bg-slate-400',
};

interface StatusIndicatorProps {
  tone?: StatusTone;
  children: React.ReactNode;
  className?: string;
}

/** Quiet, enterprise-grade status indicator: 6px semantic dot + crisp neutral text. */
export function StatusIndicator({
  tone = 'neutral',
  children,
  className,
}: StatusIndicatorProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-slate-700',
        className
      )}
    >
      <span
        className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT_CLASS[tone])}
        aria-hidden="true"
      />
      <span>{children}</span>
    </span>
  );
}
