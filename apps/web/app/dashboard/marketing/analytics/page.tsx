'use client';

import { useState } from 'react';
import { useData } from '../../../../components/business/useData';
import { useLocale } from '../../../../components/product/locale';
import { AdAttribution } from './AdAttribution';
import { LeadScoring } from './LeadScoring';
import styles from '../marketing.module.css';

const metrics = [
  ['published', 'المنشورات المنشورة', 'Published posts'],
  ['scheduled', 'المنشورات المجدولة', 'Scheduled posts'],
  ['comments', 'التعليقات المستلمة', 'Received comments'],
  ['automaticReplies', 'الردود التلقائية', 'Automatic replies'],
] as const;
type Row = { day: string; channel: string } & Record<(typeof metrics)[number][0], number>;
const isoDate = (value: Date) => value.toISOString().slice(0, 10);

export default function MarketingAnalytics() {
  const { t, language } = useLocale();
  const today = new Date();
  const [range, setRange] = useState({
    from: isoDate(new Date(today.getTime() - 29 * 86400_000)),
    until: isoDate(today),
    channel: '',
  });
  const duration = Date.parse(range.until) - Date.parse(range.from);
  const valid = Number.isFinite(duration) && duration >= 0 && duration <= 365 * 86400_000;
  const path = valid
    ? '/commerce/social/analytics?' +
      new URLSearchParams({
        from: range.from,
        until: range.until,
        ...(range.channel && { channel: range.channel }),
      })
    : null;
  const report = useData(path, { rows: [] as Row[] });
  const ready = !!path && report.loadedPath === path && !report.loading && !report.error;
  const number = new Intl.NumberFormat(language);
  const date = new Intl.DateTimeFormat(language, { timeZone: 'UTC', dateStyle: 'medium' });

  function exportReport() {
    const header = ['date', 'channel', ...metrics.map(([key]) => key)];
    const csv = [
      header.join(','),
      ...report.data.rows.map((row) =>
        [row.day, row.channel, ...metrics.map(([key]) => row[key])].join(','),
      ),
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'marketing-activity-' + range.from + '-' + range.until + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <main className={styles.page}>
      <header className={styles.heading}>
        <div className="page-heading">
          <h1>{t('التقارير والتحليلات', 'Marketing Analytics')}</h1>
          <p>
            {t(
              'نشاط المنشورات والتعليقات المسجّل داخل Bot Two. التواريخ بتوقيت UTC.',
              'Post and comment activity recorded in Bot Two. Dates use UTC.',
            )}
          </p>
        </div>
        <button
          className="btn"
          disabled={!ready || report.data.rows.length === 0}
          onClick={exportReport}
        >
          {t('تصدير CSV', 'Export CSV')}
        </button>
      </header>
      <div className={styles.tools}>
        <label className="field">
          {t('من تاريخ', 'From')}
          <input
            type="date"
            value={range.from}
            onChange={(event) => setRange({ ...range, from: event.target.value })}
          />
        </label>
        <label className="field">
          {t('إلى تاريخ', 'To')}
          <input
            type="date"
            value={range.until}
            onChange={(event) => setRange({ ...range, until: event.target.value })}
          />
        </label>
        <label className="field">
          {t('القناة', 'Channel')}
          <select
            value={range.channel}
            onChange={(event) => setRange({ ...range, channel: event.target.value })}
          >
            <option value="">{t('كل القنوات', 'All channels')}</option>
            <option value="facebook">Facebook</option>
            <option value="instagram">Instagram</option>
          </select>
        </label>
      </div>
      {!valid ? (
        <p className="notice error" role="alert">
          {t('اختر فترة صحيحة لا تتجاوز 366 يومًا.', 'Select a valid range of at most 366 days.')}
        </p>
      ) : report.error ? (
        <div className="notice error" role="alert">
          {t('تعذر تحميل التقرير.', 'Could not load the report.')}{' '}
          <button className="btn" onClick={() => void report.reload()}>
            {t('إعادة المحاولة', 'Retry')}
          </button>
        </div>
      ) : !ready ? (
        <p role="status">{t('جارٍ تحميل التقرير…', 'Loading report…')}</p>
      ) : (
        <>
          <section className={styles.metrics} aria-label={t('مؤشرات النشاط', 'Activity metrics')}>
            {metrics.map(([key, ar, en]) => (
              <div className={styles.panel} key={key}>
                <span>{t(ar, en)}</span>
                <strong>
                  {number.format(report.data.rows.reduce((sum, row) => sum + row[key], 0))}
                </strong>
              </div>
            ))}
          </section>
          <section className={styles.panel}>
            <h2>{t('النشاط اليومي حسب القناة', 'Daily activity by channel')}</h2>
            {report.data.rows.length === 0 ? (
              <p className="muted">
                {t('لا يوجد نشاط مسجّل خلال الفترة.', 'No recorded activity in this period.')}
              </p>
            ) : (
              <div className={styles.reportTable}>
                <table>
                  <thead>
                    <tr>
                      <th>{t('اليوم', 'Date')}</th>
                      <th>{t('القناة', 'Channel')}</th>
                      {metrics.map(([key, ar, en]) => (
                        <th key={key}>{t(ar, en)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.rows.map((row) => (
                      <tr key={row.day + row.channel}>
                        <th scope="row">{date.format(new Date(row.day + 'T00:00:00Z'))}</th>
                        <td>{row.channel === 'facebook' ? 'Facebook' : 'Instagram'}</td>
                        {metrics.map(([key]) => (
                          <td key={key}>{number.format(row[key])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      <p className="notice">
        {t(
          'الوصول والظهور والإنفاق غير متاحة في تقرير نشاط المنشورات والتعليقات.',
          'Reach, impressions and spend are unavailable in the post and comment activity report.',
        )}
      </p>
      {valid && !range.channel && <AdAttribution from={range.from} until={range.until} />}
      <LeadScoring />
    </main>
  );
}
