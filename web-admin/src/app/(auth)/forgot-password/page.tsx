'use client';

import { AuthFrame } from '@/components/auth/auth-frame';
import styles from '@/components/auth/auth-frame.module.css';
import { useLocale } from '@/i18n/provider';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authRepository } from '@/infrastructure/repositories/auth.repository';
import { CheckCircle2, Mail } from 'lucide-react';
import Link from 'next/link';
import { FormEvent, useEffect, useRef, useState } from 'react';

export default function ForgotPasswordPage() {
  const { t } = useLocale();
  const [email, setEmail] = useState('');
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (done) statusRef.current?.focus();
  }, [done]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const normalizedEmail = email.trim().toLowerCase();
    setBusy(true);
    setError('');
    try {
      await authRepository.requestPasswordReset(normalizedEmail);
      setSubmittedEmail(normalizedEmail);
      setDone(true);
    } catch {
      setError(t("Chưa thể gửi yêu cầu. Kiểm tra kết nối và thử lại."));
    } finally {
      setBusy(false);
    }
  }

  return <AuthFrame>
      {done ? <div ref={statusRef} role="status" aria-live="polite" tabIndex={-1} className="outline-none">
        <CheckCircle2 size={42} className="mb-4 text-emerald-700" />
        <h1 id="auth-title" className={styles.title}>{t("Kiểm tra hộp thư")}</h1>
        <p className={styles.lead}>{t("Nếu")}{" "}{submittedEmail}{" "}{t("thuộc một tài khoản SwiftRoute, email đặt lại mật khẩu đã được gửi. Hãy kiểm tra cả thư rác.")}</p>
        <Link href="/login" className="mt-7 inline-flex min-h-11 items-center rounded-sm bg-[var(--swift-brand-primary)] px-5 text-sm font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">{t("Về đăng nhập")}</Link>
      </div> : <>
        <Mail size={38} className="mb-4 text-[var(--swift-brand-primary)]" />
        <h1 id="auth-title" className={styles.title}>{t("Quên mật khẩu")}</h1>
        <p className={styles.lead}>{t("Nhập email tài khoản. Liên kết đặt lại mật khẩu có hiệu lực trong 15 phút.")}</p>
        <form onSubmit={submit} className="mt-7 space-y-4">
          <Input id="email" label={t("Email tài khoản")} type="email" autoComplete="email" required disabled={busy} value={email} onChange={(event) => setEmail(event.target.value)} />
          {error && <p role="alert" className="rounded-sm bg-red-50 p-3 text-sm leading-5 text-red-700">{error}</p>}
          <Button type="submit" size="lg" isLoading={busy} className={`${styles.primary} w-full cursor-pointer`}>{t("Gửi liên kết đặt lại")}</Button>
        </form>
        <Link href="/login" className="mt-5 inline-flex text-sm font-medium text-slate-700 underline-offset-4 hover:underline">{t("Trở về đăng nhập")}</Link>
      </>}
    </AuthFrame>;
}
