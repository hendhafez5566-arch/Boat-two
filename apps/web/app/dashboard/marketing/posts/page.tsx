'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useData } from '../../../../components/business/useData';
import { ExternalDeliveryNotice } from '../../../../components/product/ExternalDeliveryNotice';
import { useLocale } from '../../../../components/product/locale';
import { NavIcon } from '../../../../components/product/NavIcon';
import { statusLabel } from '../../../../components/product/status';
import {
  SOCIAL_FORMATS,
  SocialFormat,
  SocialPost,
  socialFormat,
} from '../../../../lib/social-posts';
import styles from '../marketing.module.css';

const views = [
  ['month', 'الشهر', 'Month'],
  ['week', 'الأسبوع', 'Week'],
  ['list', 'القائمة', 'List'],
] as const;
const statuses = ['draft', 'scheduled', 'sending', 'published', 'failed', 'ambiguous'];
type View = (typeof views)[number][0];
const perPage = 50;

function offsetDay(date: Date, delta: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
}

export default function PostsCalendar() {
  const { t, language } = useLocale();
  const [view, setView] = useState<View>('month');
  const [anchor, setAnchor] = useState(() => new Date());
  const [query, setQuery] = useState('');
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  const first = view === 'week' ? anchor : new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = offsetDay(first, -first.getDay());
  const nextMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
  const end =
    view === 'week' ? offsetDay(start, 7) : offsetDay(nextMonth, (7 - nextMonth.getDay()) % 7);
  const days: Date[] = [];
  for (let day = start; day < end; day = offsetDay(day, 1)) days.push(day);

  const path =
    '/commerce/social/index?' +
    new URLSearchParams({
      q: query.trim(),
      limit: String(perPage),
      page: String(page),
      ...(channel && { channelType: channel }),
      ...(status && { status }),
      ...(view !== 'list' && { from: start.toISOString(), until: end.toISOString() }),
    });
  const posts = useData(path, { items: [] as SocialPost[], total: 0 });
  const ready = posts.loadedPath === path && !posts.loading && !posts.error;
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  const dateTime = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const month = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' });
  const weekday = new Intl.DateTimeFormat(language, { weekday: 'short' });
  const dayNumber = new Intl.DateTimeFormat(language, { day: 'numeric' });

  function move(delta: number) {
    setPage(1);
    setAnchor((current) =>
      view === 'week'
        ? offsetDay(current, delta * 7)
        : new Date(current.getFullYear(), current.getMonth() + delta, 1),
    );
  }

  function postLink(post: SocialPost, compact = false) {
    const base = '/dashboard/social/' + socialFormat(post);
    const href =
      post.status === 'draft' ? base + '/create?id=' + post.id : base + '?post=' + post.id;
    const title = post.name || post.body || post.channel_name;
    return (
      <Link className={styles.post} data-channel={post.channel_type} href={href} title={title}>
        <strong>{title}</strong>
        {!compact && (
          <small>
            {[
              post.channel_name,
              statusLabel(post.status, t),
              post.scheduled_at && dateTime.format(new Date(post.scheduled_at)),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        )}
      </Link>
    );
  }

  const items = ready ? posts.data.items : [];
  const agenda = (
    <ul className={styles.rows}>
      {items.map((post) => (
        <li key={post.id}>{postLink(post)}</li>
      ))}
    </ul>
  );
  const calendarTitle =
    view === 'month' ? month.format(anchor) : date.formatRange(start, offsetDay(end, -1));

  return (
    <main className={styles.page}>
      <header className={styles.heading}>
        <div className="page-heading">
          <h1>{t('المنشورات والجدولة', 'Posts & Calendar')}</h1>
          <p>
            {t(
              'خطط لمنشورات فيسبوك وإنستجرام وتابع مواعيدها.',
              'Plan Facebook and Instagram posts and track their publishing dates.',
            )}
          </p>
        </div>
        <Link className="btn btn-primary" href="/dashboard/social/multimedia/create">
          <NavIcon name="plus" /> {t('إنشاء منشور', 'Create post')}
        </Link>
      </header>
      <ExternalDeliveryNotice publishing />
      <div className={styles.tools}>
        <input
          aria-label={t('البحث في المنشورات', 'Search posts')}
          placeholder={t('ابحث في المنشورات…', 'Search posts…')}
          type="search"
          maxLength={150}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
        />
        <select
          aria-label={t('القناة', 'Channel')}
          value={channel}
          onChange={(event) => {
            setChannel(event.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('كل القنوات', 'All channels')}</option>
          <option value="facebook">Facebook</option>
          <option value="instagram">Instagram</option>
        </select>
        <select
          aria-label={t('الحالة', 'Status')}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('كل الحالات', 'All statuses')}</option>
          {statuses.map((value) => (
            <option value={value} key={value}>
              {statusLabel(value, t)}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.views} role="group" aria-label={t('طريقة العرض', 'View')}>
        {views.map(([value, ar, en]) => (
          <button
            className="btn"
            type="button"
            key={value}
            aria-pressed={view === value}
            onClick={() => {
              setView(value);
              setPage(1);
            }}
          >
            {t(ar, en)}
          </button>
        ))}
      </div>
      <section className={styles.panel} aria-busy={posts.loading}>
        {view !== 'list' && (
          <div className={styles.period}>
            <strong>{calendarTitle}</strong>
            <div className={styles.views}>
              <button className="btn" type="button" onClick={() => move(-1)}>
                {t('السابق', 'Previous')}
              </button>
              <button
                className="btn"
                type="button"
                onClick={() => {
                  setAnchor(new Date());
                  setPage(1);
                }}
              >
                {t('اليوم', 'Today')}
              </button>
              <button className="btn" type="button" onClick={() => move(1)}>
                {t('التالي', 'Next')}
              </button>
            </div>
          </div>
        )}
        {posts.error ? (
          <p className="notice error" role="alert">
            {t('تعذر تحميل المنشورات.', 'Could not load posts.')}
            <button className="btn" type="button" onClick={() => void posts.reload()}>
              {t('إعادة المحاولة', 'Retry')}
            </button>
          </p>
        ) : !ready ? (
          <p role="status">{t('جارٍ تحميل المنشورات…', 'Loading posts…')}</p>
        ) : (
          <>
            {!items.length && (
              <p className="muted">
                {t(
                  'لا توجد منشورات مطابقة. المسودات التي بلا موعد تظهر في القائمة.',
                  'No matching posts. Drafts without a publishing date appear in List view.',
                )}
              </p>
            )}
            {view === 'list' ? (
              agenda
            ) : (
              <>
                <div className={styles.grid}>
                  {days.slice(0, 7).map((day) => (
                    <span className={styles.weekday} key={day.toISOString()}>
                      {weekday.format(day)}
                    </span>
                  ))}
                  {days.map((day) => {
                    const startTime = day.getTime();
                    const endTime = offsetDay(day, 1).getTime();
                    const entries = items.filter((post) => {
                      const time = Date.parse(post.scheduled_at ?? '');
                      return time >= startTime && time < endTime;
                    });
                    return (
                      <div key={day.toISOString()} className={styles.day}>
                        <time title={date.format(day)} dateTime={day.toISOString()}>
                          {dayNumber.format(day)}
                        </time>
                        {entries.map((post) => (
                          <div key={post.id}>{postLink(post, true)}</div>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <div className={styles.mobileAgenda}>{agenda}</div>
              </>
            )}
            {(page > 1 || posts.data.total > perPage) && (
              <div className={styles.views}>
                <button
                  type="button"
                  className="btn"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t('الصفحة السابقة', 'Previous page')}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={page * perPage >= posts.data.total}
                  onClick={() => setPage(page + 1)}
                >
                  {t('الصفحة التالية', 'Next page')}
                </button>
              </div>
            )}
          </>
        )}
      </section>
      <div className={styles.views}>
        {(Object.keys(SOCIAL_FORMATS) as SocialFormat[]).map((key) => (
          <Link className="btn" key={key} href={'/dashboard/social/' + key}>
            {t(SOCIAL_FORMATS[key].ar, SOCIAL_FORMATS[key].en)}
          </Link>
        ))}
      </div>
    </main>
  );
}
