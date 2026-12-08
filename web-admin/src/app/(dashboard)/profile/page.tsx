'use client';

import { GoogleLogin, type CredentialResponse } from '@react-oauth/google';
import { Link2, Pencil } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/application/contexts/auth-context';
import { isGoogleAuthConfigured } from '@/application/providers/google-auth-provider';
import { ProfileEmail, ProfileSurface } from '@/components/profile/profile-surface';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { accountRoleLabel } from '@/domain/entities/member.entity';
import { useLocale } from '@/i18n/provider';
import { authRepository } from '@/infrastructure/repositories/auth.repository';

type ContactDraft = { fullName: string; phoneNumber: string };
type Feedback = { text: string; error?: boolean };
const contactFormId = 'profile-contact';
const fieldLabel = 'mb-2 block text-sm font-medium text-slate-800';

export default function ProfilePage() {
  const { t, intlLocale } = useLocale();
  const { user, refreshProfile } = useAuth();
  const [draft, setDraft] = useState<ContactDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [googleFeedback, setGoogleFeedback] = useState<Feedback>();
  const nameInput = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const editing = draft !== null;

  useEffect(() => {
    if (editing) nameInput.current?.focus();
    else if (wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;

    setBusy(true);
    setFeedback(undefined);
    try {
      await authRepository.updateProfile({
        full_name: draft.fullName.trim(),
        phone_number: draft.phoneNumber.trim(),
      });
      await refreshProfile();
      setDraft(null);
      setFeedback({ text: t('Đã cập nhật hồ sơ.') });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : t('Không thể cập nhật hồ sơ'), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkGoogle(response: CredentialResponse) {
    if (!response.credential) {
      setGoogleFeedback({ text: t('Không nhận được thông tin xác thực Google.'), error: true });
      return;
    }

    setGoogleFeedback(undefined);
    try {
      await authRepository.linkGoogle(response.credential);
      await refreshProfile();
      setGoogleFeedback({ text: t('Đã liên kết tài khoản Google thành công.') });
    } catch (error) {
      setGoogleFeedback({ text: error instanceof Error ? error.message : t('Không thể liên kết tài khoản Google.'), error: true });
    }
  }

  const joined = user?.createdAt ? new Date(user.createdAt).toLocaleDateString(intlLocale) : '—';

  return (
    <ProfileSurface key={user?.id} name={user?.name} email={user?.email} actions={user && (
      <div className="flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <Button type="button" variant="outline" disabled={busy} className="min-h-11 rounded-lg"
              onClick={() => { setDraft(null); setFeedback(undefined); }}>
              {t('Hủy')}
            </Button>
            <Button type="submit" form={contactFormId} isLoading={busy} className="min-h-11 rounded-lg bg-blue-700 hover:bg-blue-800">
              {t('Lưu thay đổi')}
            </Button>
          </>
        ) : (
          <Button ref={editButton} type="button" className="min-h-11 rounded-lg bg-blue-700 hover:bg-blue-800"
            onClick={() => {
              setFeedback(undefined);
              setDraft({ fullName: user.name ?? '', phoneNumber: user.phone ?? '' });
            }}>
            <Pencil className="size-4" aria-hidden="true" />{t('Chỉnh sửa')}
          </Button>
        )}
      </div>
    )}>
      <form id={contactFormId} onSubmit={save} className="border-t border-slate-200 py-5 sm:py-6" aria-labelledby="profile-contact-heading">
        <h2 id="profile-contact-heading" className="text-base font-semibold text-slate-950">{t('Thông tin liên hệ')}</h2>
        <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <div key={editing ? 'name-editing' : 'name-readonly'}>
            <label htmlFor="profile-full-name" className={fieldLabel}>{t('Họ và tên')}</label>
            <Input id="profile-full-name" ref={nameInput} name="fullName" autoComplete="name"
              value={draft?.fullName ?? user?.name ?? ''} readOnly={!editing || busy} required={editing}
              placeholder={editing ? undefined : '—'} minLength={2} maxLength={120}
              onChange={(event) => { if (draft) setDraft({ ...draft, fullName: event.target.value }); }} />
          </div>
          <div key={editing ? 'phone-editing' : 'phone-readonly'}>
            <label htmlFor="profile-phone" className={fieldLabel}>{t('Số điện thoại')}</label>
            <Input id="profile-phone" name="phoneNumber" type="tel" autoComplete="tel"
              value={draft?.phoneNumber ?? user?.phone ?? ''} readOnly={!editing || busy} required={editing}
              placeholder={editing ? undefined : '—'} minLength={9} maxLength={20}
              onChange={(event) => { if (draft) setDraft({ ...draft, phoneNumber: event.target.value }); }} />
          </div>
        </div>
        {feedback && (
          <p role={feedback.error ? 'alert' : 'status'} className={`mt-4 text-sm ${feedback.error ? 'text-rose-700' : 'text-emerald-700'}`}>
            {feedback.text}
          </p>
        )}
        <dl className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <div>
            <dt className={fieldLabel}>{t('Vai trò')}</dt>
            <dd className="rounded-md bg-slate-50 px-3.5 py-3 text-sm text-slate-800">{t(accountRoleLabel(user?.role))}</dd>
          </div>
          <div>
            <dt className={fieldLabel}>{t('Tham gia')}</dt>
            <dd className="rounded-md bg-slate-50 px-3.5 py-3 text-sm text-slate-800">{joined}</dd>
          </div>
        </dl>
      </form>

      <ProfileEmail email={user?.email} verified={user?.emailVerified} />

      <section aria-labelledby="profile-google-heading" className="border-t border-slate-200 py-5 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <div className="min-w-0">
            <h2 id="profile-google-heading" className="flex items-center gap-2 text-base font-semibold text-slate-950">
              <Link2 className="size-4 text-slate-600" aria-hidden="true" />{t('Liên kết Google')}
            </h2>
            <p className="mt-1 text-sm text-slate-600">{t('Liên kết tài khoản Google trùng email để đăng nhập nhanh một chạm.')}</p>
          </div>
          {isGoogleAuthConfigured ? (
            <GoogleLogin
              text="continue_with"
              theme="outline"
              size="large"
              onSuccess={handleLinkGoogle}
              onError={() => setGoogleFeedback({ text: t('Xác thực Google thất bại.'), error: true })}
            />
          ) : (
            <p className="text-xs text-slate-600">{t('Đăng nhập Google chưa được cấu hình.')}</p>
          )}
        </div>
        {googleFeedback && (
          <p role={googleFeedback.error ? 'alert' : 'status'} className={`mt-3 text-sm ${googleFeedback.error ? 'text-rose-700' : 'text-emerald-700'}`}>
            {googleFeedback.text}
          </p>
        )}
      </section>
    </ProfileSurface>
  );
}
