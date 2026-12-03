'use client';

import { useLocale } from '@/i18n/provider';

import { useAuth } from '@/application/contexts/auth-context';
import { isGoogleAuthConfigured } from '@/application/providers/google-auth-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isSystemAdmin, portalHome } from '@/lib/portal-access';
import { CredentialResponse, GoogleLogin } from '@react-oauth/google';
import { AuthFrame } from './auth-frame';
import styles from './auth-frame.module.css';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export function PortalLoginForm({ portal }: { portal: 'tenant' | 'admin' }) {
  const { t } = useLocale();
  const admin = portal === 'admin';
  const { user, token, login, loginWithGoogle, isLoading } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [googleBusy, setGoogleBusy] = useState(false);
  const googleContainerRef = useRef<HTMLDivElement>(null);
  const [googleButtonWidth, setGoogleButtonWidth] = useState<number | null>(null);
  const pending = busy || googleBusy || isLoading;
  useEffect(() => {
    if (busy || isLoading || !token || !user) return;
    if (!admin || isSystemAdmin(user)) router.replace(portalHome(user));
  }, [admin, busy, isLoading, router, token, user]);

  useEffect(() => {
    if (admin || !isGoogleAuthConfigured) return;
    const container = googleContainerRef.current;
    if (!container) return;

    const updateWidth = () => {
      const measured = Math.floor(container.getBoundingClientRect().width);
      if (measured > 0) {
        // Google Identity Services button supports widths between 200px and 400px
        const clamped = Math.min(400, Math.max(200, measured));
        setGoogleButtonWidth((prev) => (prev === clamped ? prev : clamped));
      }
    };

    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(container);
    return () => observer.disconnect();
  }, [admin]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const fields = new FormData(event.currentTarget);
    try {
      const profile = await login(String(fields.get('email')).trim(), String(fields.get('password')));
      if (admin && !isSystemAdmin(profile)) {
        setError(t("Tài khoản này không có quyền quản trị hệ thống. Hãy đăng nhập tại cổng khách thuê."));
        return;
      }
      router.replace(portalHome(profile));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Đăng nhập thất bại"));
    } finally {
      setBusy(false);
    }
  }
  async function handleGoogleLogin(
    response: CredentialResponse
  ) {
    if (admin || pending) return;

    if (!response.credential) {
      setError(
        t("Không nhận được thông tin xác thực Google")
      );
      return;
    }

    setGoogleBusy(true);
    setError('');

    try {
      const profile = await loginWithGoogle(
        response.credential
      );

      router.replace(portalHome(profile));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Đăng nhập bằng Google thất bại")
      );
    } finally {
      setGoogleBusy(false);
    }
  }

  return (
    <AuthFrame>
      <h1 id="auth-title" className={styles.title}>
        {admin ? t('Đăng nhập quản trị hệ thống') : t('Đăng nhập')}
      </h1>
      <p className={styles.lead}>
        {admin ? t('Cổng quản trị và xét duyệt doanh nghiệp') : t('Không gian quản lý doanh nghiệp và giao hàng')}
      </p>
      <form onSubmit={submit} className="mt-7 space-y-4">
        <Input name="email" label="Email" type="email" autoComplete="username" required />
        <Input name="password" label={t('Mật khẩu')} type="password" autoComplete="current-password" required minLength={6} />
        {!admin && (
          <div className="flex justify-end">
            <Link href="/forgot-password" className={`${styles.link} inline-flex min-h-11 items-center text-sm`}>
              {t('Quên mật khẩu?')}
            </Link>
          </div>
        )}
        {error && <p role="alert" className="rounded-sm bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {admin && token && user && !isSystemAdmin(user) && !error && (
          <p role="alert" className="rounded-sm bg-amber-50 p-3 text-sm text-amber-900">
            {t('Phiên hiện tại thuộc khách thuê. Hãy dùng tài khoản quản trị hệ thống.')}
          </p>
        )}
        <Button type="submit" size="lg" className={`${styles.primary} w-full cursor-pointer`} isLoading={busy || googleBusy} disabled={pending}>
          {t('Đăng nhập')}
        </Button>
        {!admin && isGoogleAuthConfigured && (
          <>
            <div className="flex items-center gap-3 text-sm text-slate-600">
              <div aria-hidden="true" className="flex-1 border-t border-slate-200" />
              {t('hoặc')}
              <div aria-hidden="true" className="flex-1 border-t border-slate-200" />
            </div>
            <div
              ref={googleContainerRef}
              className="flex min-h-11 w-full items-center justify-center [&>div]:flex [&>div]:w-full [&>div]:justify-center"
            >
              {googleButtonWidth !== null && (
                <GoogleLogin
                  key={googleButtonWidth}
                  text="continue_with"
                  theme="outline"
                  size="large"
                  width={String(googleButtonWidth)}
                  onSuccess={handleGoogleLogin}
                  onError={() => setError(t('Đăng nhập bằng Google thất bại'))}
                />
              )}
            </div>
          </>
        )}
      </form>
      {!admin && (
        <p className="mt-5 text-sm text-slate-600">
          {t('Chưa có tài khoản?')}{' '}
          <Link href="/register" className={styles.link}>{t('Tạo tài khoản quản trị')}</Link>
        </p>
      )}
      <p className="mt-4 text-sm">
        <Link href={admin ? '/login' : '/admin/login'} className={styles.link}>
          {admin ? t('Đến cổng khách thuê') : t('Quản trị hệ thống')}
        </Link>
      </p>
    </AuthFrame>
  );
}
