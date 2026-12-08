import { Manrope } from 'next/font/google';
import type { ReactNode } from 'react';

const manrope = Manrope({ subsets: ['latin', 'vietnamese'], display: 'swap' });

export default function OverviewLayout({ children }: { children: ReactNode }) {
  return <div className={manrope.className}>{children}</div>;
}
