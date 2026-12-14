'use client';

import { useLocale } from '@/i18n/provider';

import { useAuth } from '@/application/contexts/auth-context';
import { Button } from '@/components/ui/button';
import { SlidingTabIndicator } from '@/components/ui/sliding-tab-indicator';
import { Input } from '@/components/ui/input';
import { authRepository, type InvitationPreview } from '@/infrastructure/repositories/auth.repository';
import { memberRepository } from '@/infrastructure/repositories/member.repository';
import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';

export default function InvitationPage() {
  const { t, intlLocale } = useLocale();
  const { user, login, refreshProfile, isLoading } = useAuth();
  const [invitation, setInvitation] = useState<InvitationPreview | null>(null);
  const [token, setToken] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [accepted, setAccepted] = useState(false);

  const loadInvitation = useCallback(async (cleanToken: string) => {
    if (!cleanToken) return;
    setBusy(true);
    setError('');
    try {
      const data = await authRepository.previewInvitation(cleanToken);
      setToken(cleanToken);
      setInvitation(data);
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('driver_invitation_token', cleanToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải thông tin lời mời. Vui lòng kiểm tra lại mã token.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const raw =
      new URLSearchParams(window.location.search).get('token') ||
      sessionStorage.getItem('driver_invitation_token') ||
      '';
    if (raw) {
      authRepository
        .previewInvitation(raw.trim())
        .then((data) => {
          if (!active) return;
          setToken(raw.trim());
          setInvitation(data);
          sessionStorage.setItem('driver_invitation_token', raw.trim());
        })
        .catch((err) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : 'Không thể tải thông tin lời mời.');
        });
    }
    return () => {
      active = false;
    };
  }, []);

  function handleManualTokenSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!manualToken.trim()) {
      setError('Vui lòng nhập mã kích hoạt lời mời.');
      return;
    }
    void loadInvitation(manualToken.trim());
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invitation) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError(''); setNotice('');
    try {
      const password = String(fields.get('password'));
      if (mode === 'register') {
        await authRepository.register({
          email: invitation.email, password,
          full_name: String(fields.get('fullName')).trim(),
          phone_number: String(fields.get('phoneNumber')).trim(),
        });
        setMode('login');
        setNotice(t("Tài khoản đã được tạo. Mở email để xác minh, sau đó quay lại đây và đăng nhập."));
        return;
      }
      await login(invitation.email, password);
    } catch (err) { setError(err instanceof Error ? err.message : t("Chưa thể đăng nhập.")); }
    finally { setBusy(false); }
  }

  async function act(action: 'accept' | 'verify' | 'refresh') {
    setBusy(true); setError(''); setNotice('');
    try {
      if (action === 'verify') {
        await authRepository.resendVerification();
        setNotice(t("Đã yêu cầu gửi email xác minh. Kiểm tra hộp thư và thư rác."));
      } else if (action === 'refresh') {
        const profile = await refreshProfile();
        if (!profile?.emailVerified) setNotice(t("Email chưa được xác minh. Hãy mở liên kết trong email rồi thử lại."));
      } else {
        await memberRepository.acceptInvitation({ token });
        setAccepted(true);
        sessionStorage.removeItem('driver_invitation_token');
        await refreshProfile();
      }
    } catch (err) { setError(err instanceof Error ? err.message : t("Không thể thực hiện. Vui lòng thử lại.")); }
    finally { setBusy(false); }
  }

  const matchingEmail = user?.email.toLowerCase() === invitation?.email.toLowerCase();
  const valid = invitation?.status === 'PENDING';
  const isDriver = invitation?.role === 'DRIVER';

  const headingText = accepted
    ? isDriver
      ? t('Đã tham gia đội ngũ giao hàng')
      : t('Đã tham gia doanh nghiệp')
    : isDriver
      ? t('Lời mời tham gia giao hàng')
      : t('Lời mời tham gia doanh nghiệp');

  const subheadingText = accepted
    ? isDriver
      ? t('Tài khoản đã liên kết. Mở ứng dụng tài xế để hoàn thiện hồ sơ.')
      : t('Tài khoản đã liên kết. Bạn có thể vào trang quản trị.')
    : isDriver
      ? t('Xác nhận tham gia trên trình duyệt, sau đó cài ứng dụng tài xế.')
      : t('Xác nhận tham gia vận hành cùng doanh nghiệp.');

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 p-4">
      <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 sm:p-9 shadow-sm">
        <p className="mb-6 text-base font-semibold text-slate-900">SwiftRoute</p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950">{headingText}</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">{subheadingText}</p>

        {error && <p role="alert" className="mt-5 rounded-sm bg-red-50 p-3 text-sm text-red-800">{t(error)}</p>}
        {notice && <p role="status" className="mt-5 rounded-sm bg-blue-50 p-3 text-sm text-blue-800">{notice}</p>}

        {!accepted && !invitation && (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
              <p className="text-sm font-semibold text-slate-900">
                {t('Nhập mã lời mời')}
              </p>
              <form onSubmit={handleManualTokenSubmit} className="mt-3 space-y-3">
                <Input
                  label={t('Mã token kích hoạt')}
                  placeholder="acb8333024fd..."
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  required
                  autoComplete="off"
                  className="font-mono text-xs"
                />
                <Button type="submit" isLoading={busy} className="min-h-11 w-full bg-blue-600 hover:bg-blue-700">
                  {t('Kiểm tra và mở lời mời')}
                </Button>
              </form>
            </div>
          </div>
        )}

        {!accepted && invitation && (
          <>
            <dl className="my-6 space-y-3 rounded-sm bg-slate-50 p-4 text-sm">
              <div>
                <dt className="text-slate-600">{t('Doanh nghiệp')}</dt>
                <dd className="mt-1 font-medium">{invitation.business_name || 'SwiftRoute Business'}</dd>
              </div>
              <div>
                <dt className="text-slate-600">{t('Email được mời')}</dt>
                <dd className="mt-1 break-all font-medium">{invitation.email}</dd>
              </div>
              <div>
                <dt className="text-slate-600">{t('Vai trò')}</dt>
                <dd className="mt-1 font-medium">
                  {invitation.role === 'DRIVER'
                    ? t('Tài xế')
                    : invitation.role === 'OPERATOR'
                      ? t('Điều phối viên')
                      : t('Thành viên quản trị')}
                </dd>
              </div>
              <div>
                <dt className="text-slate-600">{t('Hạn nhận lời mời')}</dt>
                <dd className="mt-1">{new Date(invitation.expires_at).toLocaleString(intlLocale)}</dd>
              </div>
            </dl>

            {!valid ? (
              <p role="status" className="text-sm leading-6 text-slate-700">
                {invitation.status === 'ACCEPTED'
                  ? t('Lời mời đã được chấp nhận.')
                  : t('Lời mời đã hết hạn hoặc bị thu hồi. Hãy liên hệ doanh nghiệp để nhận lời mời mới.')}
              </p>
            ) : isLoading ? (
              <p role="status" className="text-sm text-slate-600">{t('Đang kiểm tra tài khoản…')}</p>
            ) : !user ? (
              <form onSubmit={authenticate} className="space-y-4">
                <div className="relative isolate flex gap-4 text-sm">
                  <SlidingTabIndicator underline className="mt-0.5 h-px bg-slate-900" />
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    aria-pressed={mode === 'login'}
                    className="text-slate-600 aria-pressed:font-semibold aria-pressed:text-slate-900"
                  >
                    {t('Đã có tài khoản')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('register')}
                    aria-pressed={mode === 'register'}
                    className="text-slate-600 aria-pressed:font-semibold aria-pressed:text-slate-900"
                  >
                    {t('Tạo tài khoản')}
                  </button>
                </div>
                <Input label="Email" type="email" value={invitation.email} readOnly autoComplete="username" />
                {mode === 'register' && (
                  <>
                    <Input label={t('Họ và tên')} name="fullName" required autoComplete="name" />
                    <Input label={t('Số điện thoại')} name="phoneNumber" required type="tel" autoComplete="tel" pattern="\+?[0-9]{9,15}" />
                  </>
                )}
                <Input
                  label={t('Mật khẩu')}
                  name="password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                />
                <Button type="submit" isLoading={busy} className="min-h-11 w-full bg-blue-600 hover:bg-blue-700">
                  {mode === 'register' ? t('Tạo tài khoản và xác minh email') : t('Đăng nhập để tiếp tục')}
                </Button>
              </form>
            ) : !matchingEmail ? (
              <p role="alert" className="text-sm leading-6 text-red-800">
                {t('Bạn đang đăng nhập bằng')} {user.email}
                {t('. Hãy đăng xuất và mở lại lời mời bằng đúng email')} {invitation.email}.
              </p>
            ) : !user.emailVerified ? (
              <div className="space-y-3">
                <p className="text-sm leading-6 text-slate-700">
                  {t('Xác minh email trước khi xác nhận tham gia. Mở liên kết trong email rồi quay lại đây.')}
                </p>
                <Button disabled={busy} onClick={() => act('verify')} variant="outline" className="min-h-11 w-full">
                  {t('Gửi lại email xác minh')}
                </Button>
                <Button disabled={busy} onClick={() => act('refresh')} className="min-h-11 w-full">
                  {t('Tôi đã xác minh, kiểm tra lại')}
                </Button>
              </div>
            ) : (
              <Button isLoading={busy} onClick={() => act('accept')} className="min-h-11 w-full bg-emerald-600 hover:bg-emerald-700 text-white font-medium">
                {t('Xác nhận tham gia doanh nghiệp')}
              </Button>
            )}
          </>
        )}

        {accepted && (
          <div className="mt-6">
            <Link href={isDriver ? '/drivers' : '/orders'} className="block w-full">
              <Button className="min-h-11 w-full bg-blue-600 hover:bg-blue-700">
                {t('Bắt đầu làm việc')} &rarr;
              </Button>
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}

