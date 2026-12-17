'use client';

import { cn } from '@/lib/utils';
import Skeleton from 'react-loading-skeleton';

type LoadingSkeletonProps = {
  label: string;
  className?: string;
  variant?: 'list' | 'form' | 'map';
};

export function LoadingSkeleton({ label, className, variant = 'list' }: LoadingSkeletonProps) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className={cn('leading-none', variant === 'map' && 'relative h-full min-h-48')}>
        {variant === 'map' ? (
          <Skeleton height="100%" containerClassName="absolute inset-0 block" />
        ) : variant === 'form' ? (
          <div className="space-y-5">
            <Skeleton width="min(45%, 15rem)" height={24} containerClassName="block" />
            <div className="grid gap-4 rounded-md border border-slate-200 p-4 sm:grid-cols-2 sm:p-5">
              {[1, 2, 3, 4].map((field) => (
                <div key={field} className="space-y-2">
                  <Skeleton width="42%" height={12} containerClassName="block" />
                  <Skeleton height={36} containerClassName="block" />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3].map((row) => (
              <div key={row} className="grid min-h-12 grid-cols-[minmax(0,1fr)_minmax(0,0.5fr)] items-center gap-4 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.5fr)]">
                <Skeleton width={row === 2 ? '58%' : '76%'} height={14} />
                <Skeleton width="66%" height={14} containerClassName="hidden sm:block" />
                <Skeleton width="56%" height={14} containerClassName="text-right" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function WorkspaceSkeleton({ label }: { label: string }) {
  return (
    <div className="flex min-h-dvh bg-slate-50">
      <div aria-hidden="true" className="hidden w-56 shrink-0 border-r border-slate-200 bg-white p-5 lg:block">
        <Skeleton width="68%" height={24} />
        <div className="mt-8 space-y-3">
          {[1, 2, 3, 4, 5].map((row) => <Skeleton key={row} width={row % 2 ? '85%' : '65%'} height={20} />)}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div aria-hidden="true" className="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
          <Skeleton width={124} height={26} />
          <Skeleton circle width={36} height={36} />
        </div>
        <LoadingSkeleton variant="form" label={label} className="max-w-5xl p-4 sm:p-6" />
      </div>
    </div>
  );
}
