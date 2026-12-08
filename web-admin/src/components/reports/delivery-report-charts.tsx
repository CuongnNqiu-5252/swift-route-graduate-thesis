'use client';

import { useLocale } from '@/i18n/provider';
import type { DeliveryReportDay } from '@/infrastructure/repositories/delivery-report.repository';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

function VisibleReportPlot({ children }: { children: ReactNode }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const target = marker.current;
    if (!target) return;

    if (typeof IntersectionObserver !== 'function') {
      const frame = requestAnimationFrame(() => setReady(true));
      return () => cancelAnimationFrame(frame);
    }

    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      setReady(true);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative h-64 min-w-0 text-xs">
      {/* Start when the bottom of the plot is visible, where the bars begin growing. */}
      <span ref={marker} aria-hidden="true" className="pointer-events-none absolute bottom-10 left-1/2 size-px" />
      {ready && children}
    </div>
  );
}

export function DeliveryReportCharts({ days }: { days: DeliveryReportDay[] }) {
  const { t, intlLocale } = useLocale();
  const chartId = useId();
  const date = new Intl.DateTimeFormat(intlLocale, { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
  const fullDate = new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeZone: 'UTC' });
  const number = new Intl.NumberFormat(intlLocale);
  const percent = new Intl.NumberFormat(intlLocale, { style: 'percent', maximumFractionDigits: 1 });
  const data = [...days].reverse().map((day) => ({
    ...day,
    punctuality: day.with_deadline ? day.on_time / day.with_deadline : null,
    firstSuccess: day.first_attempts ? day.first_successes / day.first_attempts : null,
  }));
  const charts = [
    { title: t('Kết quả theo ngày'), rates: false, series: [
      { key: 'delivered', name: t('Đã giao'), color: '#1d4ed8' },
      { key: 'failures', name: t('Lượt giao thất bại'), color: '#b45309' },
    ] },
    { title: t('Tỷ lệ giao hàng theo ngày'), rates: true, series: [
      { key: 'punctuality', name: t('Tỷ lệ giao đúng hẹn'), color: '#047857' },
      { key: 'firstSuccess', name: t('Thành công lần đầu'), color: '#1d4ed8' },
    ] },
  ];
  const fillId = (key: string) => `delivery-${chartId}-${key}`;

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      {charts.map(({ title, rates, series }) => (
        <figure key={title} className="min-w-0 rounded-xl border border-slate-200 px-3 pb-3 pt-4 sm:px-4">
          <figcaption className="mb-4 text-base font-semibold text-slate-950">{title}</figcaption>
          {rates && !data.some((day) => day.punctuality !== null || day.firstSuccess !== null) ? (
            <p className="text-sm text-slate-600">{t('Chưa có dữ liệu để tính tỷ lệ giao hàng.')}</p>
          ) : (
            <VisibleReportPlot>
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={data} title={title} barGap="8%" barCategoryGap="12%" maxBarSize={28}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    {series.map(({ key, color }) => (
                      <linearGradient key={key} id={fillId(key)} x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor={color} />
                        <stop offset="100%" stopColor={color} stopOpacity={0.72} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="date" tickFormatter={(value) => date.format(new Date(value))}
                    minTickGap={24} tickLine={false} axisLine={false} tick={{ fill: '#475569' }} />
                  <YAxis domain={rates ? [0, 1] : [0, 'auto']} allowDecimals={rates} width={rates ? 52 : 44}
                    tickFormatter={(value) => (rates ? percent : number).format(value)}
                    tickLine={false} axisLine={false} tick={{ fill: '#475569' }} />
                  <Tooltip filterNull={false} labelFormatter={(value) => fullDate.format(new Date(String(value)))}
                    itemSorter={(item) => item.dataKey === series[0].key ? 0 : 1}
                    formatter={(value) => value == null ? '—' : (rates ? percent : number).format(Number(value))} />
                  <Legend iconType="square" itemSorter={null} />
                  {series.map(({ key, name, color }) => (
                    <Bar key={key} dataKey={key} name={name} fill={color} radius={[4, 4, 0, 0]}
                      isAnimationActive="auto" animationDuration={1500} animationEasing="linear"
                      shape={<Rectangle fill={`url(#${fillId(key)})`} />} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </VisibleReportPlot>
          )}
        </figure>
      ))}
    </div>
  );
}
