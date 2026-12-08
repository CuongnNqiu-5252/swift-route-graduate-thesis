'use client';

import { useLocale } from '@/i18n/provider';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authRepository } from '@/infrastructure/repositories/auth.repository';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, ArrowRight, Mail } from 'lucide-react';
import { AuthFrame } from '@/components/auth/auth-frame';
import styles from '@/components/auth/auth-frame.module.css';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import * as z from 'zod';

const schema = z.object({
  fullName: z.string().trim().min(2, 'Nhập họ và tên đầy đủ'),
  phoneNumber: z.string().trim().regex(/^[0-9+\s.-]{9,20}$/, 'Số điện thoại không hợp lệ'),
  email: z.string().trim().email('Email không đúng định dạng'),
  password: z.string().min(8, 'Mật khẩu cần ít nhất 8 ký tự'),
  confirmPassword: z.string().min(8, 'Nhập lại mật khẩu'),
}).refine(data => data.password === data.confirmPassword, { message: 'Mật khẩu xác nhận không khớp', path: ['confirmPassword'] });

type FormValues = z.infer<typeof schema>;

export default function RegisterPage() {
  const { t } = useLocale();
  const localizeError = (message?: string) => message ? t(message) : undefined;
  const [step, setStep] = useState(1);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const form = useForm<FormValues>({ resolver: zodResolver(schema), mode: 'onBlur' });

  async function nextIdentity() {
    if (await form.trigger(['fullName', 'phoneNumber', 'email'])) setStep(2);
  }

  async function submit(values: FormValues) {
    setBusy(true); setError('');
    try {
      await authRepository.register({ email: values.email.trim(), password: values.password, full_name: values.fullName.trim(), phone_number: values.phoneNumber.trim() });
      setSubmittedEmail(values.email.trim()); setStep(3);
    } catch (e) { setError(e instanceof Error ? e.message : t("Không thể tạo tài khoản")); }
    finally { setBusy(false); }
  }

  async function resend() {
    setBusy(true); setError(''); setNotice('');
    try { await authRepository.resendPublicVerification(submittedEmail); setNotice(t("Đã gửi lại email. Vui lòng kiểm tra cả thư rác và mục Quảng cáo.")); }
    catch (e) { setError(e instanceof Error ? e.message : t("Chưa thể gửi lại email")); }
    finally { setBusy(false); }
  }

  return (
    <AuthFrame>
      {step < 3 ? (
        <>
          <p className={styles.step}>{t('Bước')} {step} / 2</p>
          <h1 id="auth-title" className={styles.title}>
            {step === 1 ? t('Tạo tài khoản quản trị') : t('Bảo mật tài khoản')}
          </h1>
          <p className={styles.lead}>
            {step === 1
              ? t('Đây là tài khoản quản trị đầu tiên của doanh nghiệp.')
              : t('Tạo mật khẩu và kiểm tra lại trước khi gửi email xác minh.')}
          </p>
        </>
      ) : (
        <>
          <Mail className="mb-4 text-[var(--swift-brand-primary)]" size={30} aria-hidden="true" />
          <h1 id="auth-title" className={styles.title}>{t('Kiểm tra hộp thư')}</h1>
          <p className={`${styles.lead} break-words`}>
            {t('SwiftRoute đã gửi liên kết xác minh tới')}{' '}
            <strong className="text-slate-950">{submittedEmail}</strong>
            {t('. Liên kết có hiệu lực trong 24 giờ và chỉ dùng một lần.')}
          </p>
          <p className={styles.lead}>{t('Đăng nhập và tiếp tục hồ sơ doanh nghiệp.')}</p>
        </>
      )}

      {step === 1 && (
        <form className="mt-7 space-y-4" noValidate onSubmit={(event) => {
          event.preventDefault();
          void nextIdentity();
        }}>
          <Input label={t('Họ và tên')} autoComplete="name" error={localizeError(form.formState.errors.fullName?.message)} {...form.register('fullName')} />
          <Input label={t('Số điện thoại')} type="tel" autoComplete="tel" error={localizeError(form.formState.errors.phoneNumber?.message)} {...form.register('phoneNumber')} />
          <Input label={t('Email công việc')} type="email" autoComplete="email" error={localizeError(form.formState.errors.email?.message)} {...form.register('email')} />
          <Button type="submit" size="lg" className={`${styles.primary} w-full cursor-pointer`}>
            {t('Tiếp tục')} <ArrowRight size={18} aria-hidden="true" />
          </Button>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={form.handleSubmit(submit)} className="mt-7 space-y-4">
          <div className="border-l border-[var(--swift-brand-primary)] bg-[var(--swift-brand-soft)] px-4 py-3">
            <p className="text-sm text-slate-700">{t('Email xác minh sẽ được gửi tới')}</p>
            <p className="mt-1 break-words text-sm font-semibold">{form.getValues('email')}</p>
          </div>
          <Input label={t('Mật khẩu')} type="password" autoComplete="new-password" placeholder={t('Tối thiểu 8 ký tự')} error={localizeError(form.formState.errors.password?.message)} {...form.register('password')} />
          <Input label={t('Xác nhận mật khẩu')} type="password" autoComplete="new-password" error={localizeError(form.formState.errors.confirmPassword?.message)} {...form.register('confirmPassword')} />
          {error && <p role="alert" className="rounded-sm bg-red-50 p-3 text-sm text-red-800">{t(error)}</p>}
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="outline" className="min-h-12 cursor-pointer" disabled={busy} onClick={() => setStep(1)}>
              <ArrowLeft size={17} aria-hidden="true" />{t('Quay lại')}
            </Button>
            <Button type="submit" size="lg" className={`${styles.primary} grow cursor-pointer`} isLoading={busy}>
              {t('Tạo tài khoản')}
            </Button>
          </div>
        </form>
      )}

      {step === 3 ? (
        <div className="mt-7 space-y-4">
          {notice && <p role="status" className="text-sm text-emerald-800">{t(notice)}</p>}
          {error && <p role="alert" className="rounded-sm bg-red-50 p-3 text-sm text-red-800">{t(error)}</p>}
          <Button onClick={resend} variant="outline" className="min-h-12 w-full cursor-pointer" isLoading={busy}>
            {t('Gửi lại email xác minh')}
          </Button>
          <Link href="/login" className={`${styles.link} inline-flex min-h-11 items-center text-sm`}>{t('Đã xác minh, đăng nhập ngay')}</Link>
        </div>
      ) : (
        <p className="mt-6 text-sm text-slate-600">
          {t('Đã có tài khoản?')}{' '}
          <Link href="/login" className={styles.link}>{t('Đăng nhập')}</Link>
        </p>
      )}
    </AuthFrame>
  );
}
