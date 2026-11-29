'use client';

import { useState } from 'react';
import { download, exportCsv } from '../business/csv';
import { useData } from '../business/useData';
import { Button, Dialog, EmptyState, Feedback } from '../product/ProductUI';
import { useLocale } from '../product/locale';
import styles from './templates-center.module.css';

const metrics = ['total', 'queued', 'sent', 'delivered', 'read', 'failed'] as const;
type UsageRow = { day: string } & Record<(typeof metrics)[number], number>;

export function TemplateUsageDialog({ name, path, onClose }: {
  name: string;
  path: string;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [days, setDays] = useState(30);
  const query = path + '?days=' + days;
  const report = useData<{ days: number; rows: UsageRow[] }>(query, { days, rows: [] });
  const ready = report.loadedPath === query && !report.loading && !report.error;
  const labels = [t('الإجمالي', 'Total'), t('بالانتظار', 'Queued'), t('أُرسلت', 'Sent'),
    t('تم التسليم', 'Delivered'), t('تمت القراءة', 'Read'), t('فشلت', 'Failed')];
  const dayLabel = t('اليوم (UTC)', 'Day (UTC)');

  return <Dialog open title={t('سجل استخدام القالب', 'Template usage history')} onClose={onClose}>
    <div className="stack">
      <bdi>{name}</bdi>
      <div className={styles.filters}>
        <label className="field">{t('الفترة', 'Period')}
          <select value={days} onChange={e => setDays(Number(e.target.value))}>
            {[7, 30, 90].map(n => <option key={n} value={n}>{n} {t('يوم', 'days')}</option>)}
          </select>
        </label>
        <div><Button disabled={!ready || !report.data.rows.length} onClick={() => {
          const rows = report.data.rows.map(row => ({
            [dayLabel]: row.day,
            ...Object.fromEntries(metrics.map((metric, index) => [labels[index], row[metric]])),
          }));
          download(`template-usage-${days}d.csv`, exportCsv(rows, [dayLabel, ...labels]));
        }}>{t('تصدير CSV', 'Export CSV')}</Button></div>
      </div>
      {report.loading && <p role="status">{t('جارٍ تحميل السجل…', 'Loading usage…')}</p>}
      {report.error && <Feedback error>{report.error} <Button onClick={() => void report.reload()}>{t('إعادة المحاولة', 'Retry')}</Button></Feedback>}
      {ready && !report.data.rows.length && <EmptyState icon="reports"
        title={t('لا توجد رسائل مسجلة لهذا القالب في الفترة', 'No messages recorded for this template in this period')} />}
      {ready && !!report.data.rows.length && <div className={styles.usageTable}>
        <table>
          <thead><tr><th scope="col">{dayLabel}</th>{labels.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{report.data.rows.map(row => <tr key={row.day}>
            <th scope="row"><bdi>{row.day}</bdi></th>
            {metrics.map(metric => <td key={metric}>{row[metric]}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
      <small>{t('الإرسال يشمل المسلّم والمقروء، والتسليم يشمل المقروء.',
        'Sent includes delivered and read. Delivered includes read.')}</small>
    </div>
  </Dialog>;
}
