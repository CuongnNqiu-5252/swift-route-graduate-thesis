import Image from 'next/image';
import { UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getAvatar } from '@/infrastructure/repositories/avatar.repository';
import { cn } from '@/lib/utils';

export function AccountAvatar({ name, path, className }: { name?: string; path?: string; className?: string }) {
  const [image, setImage] = useState<{ path: string; url: string }>();
  const initials = (name ?? '').trim().split(/\s+/).filter(Boolean).slice(-2)
    .map((part) => [...part][0]).join('').toUpperCase();

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let url: string | undefined;
    void getAvatar(path, controller.signal).then((blob) => {
      if (!blob || controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setImage({ path, url });
    }).catch(() => { /* Keep the initials when a photo is unavailable. */ });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  return (
    <span aria-hidden="true" className={cn('flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-sm font-semibold text-slate-700', className)}>
      {image && image.path === path ? (
        <Image src={image.url} alt="" width={320} height={320} unoptimized className="size-full object-cover" />
      ) : initials || <UserRound className="size-1/2" />}
    </span>
  );
}
