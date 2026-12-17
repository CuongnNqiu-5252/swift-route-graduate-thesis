import { Camera } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { useLocale } from '@/i18n/provider';
import { avatarUploadLimit, ownAvatarPath, replaceAvatar } from '@/infrastructure/repositories/avatar.repository';
import { Button } from '@/components/ui/button';
import { AccountAvatar } from './account-avatar';

export function ProfileAvatar({ name, email }: { name?: string; email?: string }) {
  const { t } = useLocale();
  const input = useRef<HTMLInputElement>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();

  async function changePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size === 0 || file.size > avatarUploadLimit) {
      setMessage({ text: t('Chọn một ảnh JPG hoặc PNG tối đa 8 MB.'), error: true });
      return;
    }

    setBusy(true);
    setMessage(undefined);
    try {
      await replaceAvatar(file);
      setRevision((previous) => previous + 1);
      setMessage({ text: t('Đã cập nhật ảnh đại diện.'), error: false });
    } catch {
      setMessage({ text: t('Không thể cập nhật ảnh đại diện. Hãy kiểm tra ảnh và thử lại.'), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-4">
      <AccountAvatar key={revision} name={name} path={ownAvatarPath} className="size-16 bg-blue-50 text-xl text-blue-800 sm:size-20" />
      <input ref={input} type="file" accept="image/jpeg,image/png" className="hidden" onChange={changePhoto} />
      <div className="min-w-0">
        <p className="text-lg font-semibold wrap-break-word text-slate-950">{name || t('Quản trị viên')}</p>
        {email && <p className="text-sm wrap-break-word text-slate-600">{email}</p>}
        <Button type="button" variant="ghost" size="sm" isLoading={busy} onClick={() => input.current?.click()}
          className="min-h-11 gap-2 px-0 text-left text-blue-700 hover:bg-transparent hover:text-blue-900 hover:underline">
          <Camera className="size-4 shrink-0" aria-hidden="true" />{t('Đổi ảnh đại diện')}
        </Button>
        {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-rose-700' : 'text-sm text-emerald-700'}>{message.text}</p>}
      </div>
    </div>
  );
}
