'use client';

import { useData } from '../business/useData';
import { useLocale } from '../product/locale';
import { Button, Dialog, EmptyState, Feedback } from '../product/ProductUI';
import styles from './whatsapp-templates.module.css';

type TemplateHistory = {
  entries: {
    id: string;
    saved_at: string;
    action: 'created' | 'updated';
    snapshot: {
      name: string;
      language: string;
      category: string;
      status: string;
      body: string;
      folder: string;
      tags: string[];
      favorite: boolean;
      error: string | null;
    };
  }[];
  truncated: boolean;
};

export function TemplateHistoryDialog({
  template,
  onClose,
}: {
  template?: { name: string; path: string };
  onClose: () => void;
}) {
  const { t, language } = useLocale();
  const history = useData<TemplateHistory>(template?.path ?? null, { entries: [], truncated: false });
  const ready = !!template && history.loadedPath === template.path && !history.loading && !history.error;
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Dialog open={!!template} onClose={onClose} title={t('سجل إصدارات القالب', 'Template version history')}>
      <div className="stack">
        <bdi>{template?.name}</bdi>
        {history.loading && <p role="status">{t('جارٍ تحميل السجل…', 'Loading history…')}</p>}
        {history.error && <Feedback error>
          {history.error}{' '}
          <Button onClick={() => void history.reload()}>{t('إعادة المحاولة', 'Retry')}</Button>
        </Feedback>}
        {ready && !history.data.entries.length && (
          <EmptyState icon="file" title={t('لا توجد إصدارات مسجلة بعد', 'No recorded versions yet')} />
        )}
        {ready && history.data.entries.map(({ id, action, saved_at, snapshot }) => (
          <details key={id} className={styles.versionEntry}>
            <summary>
              {action === 'created' ? t('إنشاء', 'Created') : t('تحديث', 'Updated')}
              {' · '}<time dateTime={saved_at}>{date.format(new Date(saved_at))}</time>
            </summary>
            <p><bdi>{snapshot.name} · {snapshot.language} · {snapshot.category} · {snapshot.status}</bdi></p>
            {snapshot.body && <p dir="auto" className={styles.versionBody}>{snapshot.body}</p>}
            <div className="flex flex-wrap gap-2">
              {snapshot.folder && <span className="badge" dir="auto">{snapshot.folder}</span>}
              {snapshot.tags.map(tag => <span className="badge" dir="auto" key={tag}>{tag}</span>)}
              {snapshot.favorite && <span className="badge">{t('مفضلة', 'Favorite')}</span>}
            </div>
            {snapshot.error && <p dir="auto">{snapshot.error}</p>}
          </details>
        ))}
        {ready && history.data.truncated && <p>{t('يُعرض أحدث ١٠٠ إصدار.', 'Showing the latest 100 versions.')}</p>}
      </div>
    </Dialog>
  );
}
