'use client';

import Link from 'next/link';
import { useData } from '../../../components/business/useData';
import { useLocale } from '../../../components/product/locale';
import { NavIcon } from '../../../components/product/NavIcon';
import styles from './marketing.module.css';

const statuses = [
  ['published', 'المنشورات المنشورة', 'Published posts'],
  ['scheduled', 'المنشورات المجدولة', 'Scheduled posts'],
  ['draft', 'المسودات', 'Drafts'],
] as const;

export default function MarketingOverview() {
  const { t, language } = useLocale();
  const posts = useData('/commerce/social/index?limit=1', {
    counts: [] as Array<{ status: string; count: number }>,
  });
  const number = new Intl.NumberFormat(language);
  return (
    <main className={styles.page}>
      <header className={styles.heading}>
        <div className="page-heading">
          <h1>{t('لوحة التسويق', 'Marketing Overview')}</h1>
          <p>
            {t(
              'تابع المنشورات وافتح حملات الرسائل من مكان واحد.',
              'Track social posts and access messaging campaigns in one place.',
            )}
          </p>
        </div>
        <Link className="btn btn-primary" href="/dashboard/social/multimedia/create">
          <NavIcon name="plus" /> {t('إنشاء منشور', 'Create post')}
        </Link>
      </header>
      {posts.loading && <p role="status">{t('جارٍ تحميل المؤشرات…', 'Loading metrics…')}</p>}
      {posts.error && (
        <div className="notice error" role="alert">
          {t('تعذر تحميل مؤشرات المنشورات.', 'Could not load post metrics.')}
          <button className="btn" onClick={() => void posts.reload()}>
            {t('إعادة المحاولة', 'Retry')}
          </button>
        </div>
      )}
      {!posts.loading && !posts.error && (
        <div className={styles.metrics}>
          {statuses.map(([status, ar, en]) => (
            <div className={styles.panel} key={status}>
              <span>{t(ar, en)}</span>
              <strong>
                {number.format(
                  posts.data.counts
                    .filter((row) => row.status === status)
                    .reduce((sum, row) => sum + row.count, 0),
                )}
              </strong>
            </div>
          ))}
        </div>
      )}
      <div className={styles.views}>
        <Link className="btn" href="/dashboard/marketing/posts">
          <NavIcon name="calendar" /> {t('المنشورات والجدولة', 'Posts & Calendar')}
        </Link>
        <Link className="btn" href="/dashboard/campaigns">
          <NavIcon name="campaigns" /> {t('حملات الرسائل', 'Messaging Campaigns')}
        </Link>
      </div>
    </main>
  );
}
