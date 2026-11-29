'use client';

import { useRef, useState } from 'react';
import { api } from '../../lib/api';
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
  onRestored,
}: {
  template?: { name: string; path: string; language: string; revision?: number };
  onClose: () => void;
  onRestored: (revision: number) => void;
}) {
  const { t, language } = useLocale();
  const history = useData<TemplateHistory>(template?.path ?? null, { entries: [], truncated: false });
  const ready = !!template && history.loadedPath === template.path && !history.loading && !history.error;
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const [selected, setSelected] = useState<string>();
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [restored, setRestored] = useState(false);
  const lock = useRef(false);
  async function restore(versionId: string) {
    if (!template?.revision || lock.current) return;
    lock.current = true;
    setRestoring(true);
    setRestoreError('');
    setRestored(false);
    try {
      const result = await api<{ revision: number }>(template.path + '/' + versionId + '/restore', {
        method: 'POST',
        body: JSON.stringify({ revision: template.revision }),
      });
      setSelected(undefined);
      setRestored(true);
      onRestored(result.revision);
      await history.reload();
    } catch (e) {
      setRestoreError((e as Error).message === 'Draft or historical version is no longer available'
        ? t('اتغيّرت المسودة أو الإصدار غير متاح. اقفل السجل وافتحه من جديد.', 'The draft changed or the version is unavailable. Close and reopen the history.')
        : (e as Error).message);
    } finally {
      lock.current = false;
      setRestoring(false);
    }
  }
  return (
    <Dialog open={!!template} onClose={() => { if (!lock.current) onClose(); }} title={t('سجل إصدارات القالب', 'Template version history')}>
      <div className="stack">
        <bdi>{template?.name}</bdi>
        {restored && <Feedback>{t('تم استرجاع محتوى الإصدار في المسودة.', 'Version content restored to the draft.')}</Feedback>}
        {restoreError && <Feedback error>{restoreError}</Feedback>}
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
            {!!template?.revision && snapshot.status === 'DRAFT' && snapshot.language === template.language && (
              selected === id ? (
                <div className="stack">
                  <p>{t('هيتم استبدال محتوى المسودة الحالية بمحتوى الإصدار ده.', 'Replace the current draft content with this version?')}</p>
                  <div className={styles.cardActions}>
                    <Button type="button" variant="primary" busy={restoring} onClick={() => void restore(id)}>
                      {t('تأكيد الاسترجاع', 'Confirm restore')}
                    </Button>
                    <Button type="button" disabled={restoring} onClick={() => setSelected(undefined)}>{t('إلغاء', 'Cancel')}</Button>
                  </div>
                </div>
              ) : (
                <Button type="button" disabled={restoring} onClick={() => { setSelected(id); setRestored(false); setRestoreError(''); }}>
                  {t('استرجاع محتوى الإصدار', 'Restore version content')}
                </Button>
              )
            )}
          </details>
        ))}
        {ready && history.data.truncated && <p>{t('يُعرض أحدث ١٠٠ إصدار.', 'Showing the latest 100 versions.')}</p>}
      </div>
    </Dialog>
  );
}
