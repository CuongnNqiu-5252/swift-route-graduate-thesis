import { Route } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from './auth-frame.module.css';

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className={styles.frame} aria-labelledby="auth-title">
      <section className={styles.panel}>
        <Link className={styles.brand} href="/">
          <Route size={25} strokeWidth={2.3} aria-hidden="true" />
          SwiftRoute
        </Link>
        <div className={styles.content}>{children}</div>
      </section>
      <figure className={styles.photo}>
        <figcaption>
          <a href="https://www.pexels.com/photo/a-man-and-a-woman-working-for-a-delivery-company-6169668/">
            Tima Miroshnichenko / Pexels
          </a>
        </figcaption>
      </figure>
    </main>
  );
}
