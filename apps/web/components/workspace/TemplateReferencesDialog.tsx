'use client';

import Link from 'next/link';
import { useData } from '../business/useData';
import { useLocale } from '../product/locale';
import { Button, Dialog, EmptyState, Feedback } from '../product/ProductUI';
import { statusLabel } from '../product/status';
import styles from './templates-center.module.css';

type Reference = { id: string; kind: 'campaign' | 'sequence' | 'automation' | 'flow'; name: string; status: string };

export function TemplateReferencesDialog({ name, path, onClose }: {
  name: string;
  path: string;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const result = useData<{ entries: Reference[]; truncated: boolean }>(path, { entries: [], truncated: false });
  const ready = result.loadedPath === path && !result.loading && !result.error;
  const kinds = {
    campaign: { name: t('الحملات', 'Campaigns'), href: '/dashboard/campaigns' },
    sequence: { name: t('التسلسلات', 'Sequences'), href: '/dashboard/sequences' },
    flow: { name: t('محرر البوت', 'Bot builder'), href: '/dashboard/flows' },
    automation: { name: t('الأتمتة', 'Automations'), href: '/dashboard/automations' },
  };

  return <Dialog open onClose={onClose} title={t('أماكن استخدام القالب', 'Where this template is used')}>
    <div className="stack">
      <bdi>{name}</bdi>
      {result.loading && <p role="status">{t('جارٍ تحميل الارتباطات…', 'Loading references…')}</p>}
      {result.error && <Feedback error>{result.error} <Button onClick={() => void result.reload()}>{t('إعادة المحاولة', 'Retry')}</Button></Feedback>}
      {ready && !result.data.entries.length && <EmptyState icon="templates"
        title={t('لا توجد ارتباطات مسجلة لهذا القالب', 'No references recorded for this template')} />}
      {ready && Object.entries(kinds).map(([kind, section]) => {
        const entries = result.data.entries.filter(entry => entry.kind === kind);
        if (!entries.length) return null;
        return <section className="stack" key={kind}>
          <header className={styles.heading}>
            <h3>{section.name}</h3>
            <Link className="btn" href={section.href}>{t('فتح القسم', 'Open section')}</Link>
          </header>
          <ul className={styles.templateReferences}>
            {entries.map(entry => <li key={entry.id + ':' + entry.status}>
              {entry.kind === 'flow'
                ? <Link href={section.href + '/' + entry.id}><bdi>{entry.name}</bdi></Link>
                : <bdi>{entry.name}</bdi>}<span className="badge">{statusLabel(entry.status, t)}</span>
            </li>)}
          </ul>
        </section>;
      })}
      {ready && result.data.truncated && <small>{t('يُعرض أول ١٠٠ ارتباط.', 'Showing the first 100 references.')}</small>}
    </div>
  </Dialog>;
}
