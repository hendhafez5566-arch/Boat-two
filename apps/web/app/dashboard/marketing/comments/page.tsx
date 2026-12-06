'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { useData } from '../../../../components/business/useData';
import { useLocale } from '../../../../components/product/locale';
import { Dialog } from '../../../../components/product/ProductUI';
import { api } from '../../../../lib/api';
import { CommentRules } from './CommentRules';
import styles from '../marketing.module.css';

type Comment = {
  id: string;
  author_name: string | null;
  body: string;
  channel_name: string;
  type: 'facebook' | 'instagram';
  created_at: string;
  reply_body: string | null;
  private_reply_at: string | null;
  conversation_id: string | null;
  automation_status: 'attempted' | 'sent' | 'review' | null;
};

export default function CommentAutomation() {
  const { t, language } = useLocale();
  const [view, setView] = useState('rules');
  const [channel, setChannel] = useState('');
  const [page, setPage] = useState(1);
  const [privateMode, setPrivateMode] = useState(false);
  const [selected, setSelected] = useState<Comment | null>(null);
  const [reply, setReply] = useState('');
  const [sendError, setSendError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const path =
    '/commerce/social/comments?' +
    new URLSearchParams({
      page: String(page),
      ...(channel && { channelType: channel }),
      ...(view === 'log' && { automatedOnly: 'true' }),
    });
  const comments = useData(path, {
    items: [] as Comment[],
    hasMore: false,
    repliesEnabled: false,
    privateRepliesEnabled: false,
  });
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const ready = comments.loadedPath === path && !comments.loading && !comments.error;
  return (
    <main className={styles.page}>
      <header className="page-heading">
        <h1>{t('التعليقات والردود التلقائية', 'Comment Automation')}</h1>
        <p>
          {t(
            'تعليقات فيسبوك وإنستجرام الواردة من القنوات المرتبطة.',
            'Incoming Facebook and Instagram comments from connected channels.',
          )}
        </p>
      </header>
      <div
        className={styles.views}
        role="group"
        aria-label={t('أقسام التعليقات', 'Comment sections')}
      >
        {[
          ['rules', t('قواعد الرد التلقائي', 'Automatic reply rules')],
          ['comments', t('التعليقات', 'Comments')],
          ['log', t('سجل التنفيذ', 'Execution log')],
        ].map(([value, label]) => (
          <button
            className="btn"
            key={value}
            aria-pressed={view === value}
            onClick={() => {
              setView(value);
              setPage(1);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {ready && !comments.data.repliesEnabled && (
        <p className="notice" role="status">
          {t(
            'الإرسال الخارجي معطّل في هذه البيئة.',
            'External sending is disabled in this environment.',
          )}
        </p>
      )}
      {view === 'rules' ? (
        <CommentRules canSend={ready && comments.data.repliesEnabled} />
      ) : (
        <section className={styles.panel} aria-busy={comments.loading}>
          <div className={styles.heading}>
            <h2>
              {view === 'log' ? t('سجل التنفيذ', 'Execution log') : t('التعليقات', 'Comments')}
            </h2>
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
          </div>
          {comments.error ? (
            <div className="notice error" role="alert">
              {t('تعذر تحميل التعليقات.', 'Could not load comments.')}
              <button className="btn" onClick={() => void comments.reload()}>
                {t('إعادة المحاولة', 'Retry')}
              </button>
            </div>
          ) : !ready ? (
            <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>
          ) : (
            <>
              {comments.data.items.length === 0 && (
                <p className="muted">
                  {t(
                    'لا توجد تعليقات واردة لهذه القنوات.',
                    'No incoming comments for these channels.',
                  )}
                </p>
              )}
              <ul className={styles.rows}>
                {comments.data.items.map((comment) => (
                  <li key={comment.id} className={styles.panel}>
                    <strong>{comment.author_name || t('صاحب التعليق', 'Comment author')}</strong>
                    <small>
                      {comment.channel_name} ·{' '}
                      {comment.type === 'facebook' ? 'Facebook' : 'Instagram'} ·{' '}
                      {date.format(new Date(comment.created_at))}
                    </small>
                    <p dir="auto">{comment.body}</p>
                    {comment.automation_status && (
                      <small>
                        {comment.automation_status === 'sent'
                          ? t('تم الرد تلقائيًا', 'Automatic reply sent')
                          : t('الرد التلقائي بانتظار المراجعة', 'Automatic reply requires review')}
                      </small>
                    )}
                    {comment.reply_body ? (
                      <div className="notice">
                        <strong>{t('رد الشركة', 'Company reply')}</strong>
                        <p dir="auto">{comment.reply_body}</p>
                      </div>
                    ) : (
                      comments.data.repliesEnabled && (
                        <button
                          className="btn"
                          onClick={() => {
                            setPrivateMode(false);
                            setSelected(comment);
                            setReply('');
                            setSendError('');
                          }}
                        >
                          {t('رد علني', 'Public reply')}
                        </button>
                      )
                    )}
                    {comment.private_reply_at ? (
                      <div className={styles.views}>
                        <span>{t('تم إرسال رد خاص', 'Private reply sent')}</span>
                        {comment.conversation_id && (
                          <Link
                            className="btn"
                            href={'/dashboard/inbox?conversation=' + comment.conversation_id}
                          >
                            {t('فتح المحادثة', 'Open conversation')}
                          </Link>
                        )}
                      </div>
                    ) : (
                      comments.data.privateRepliesEnabled && (
                        <button
                          className="btn"
                          onClick={() => {
                            setPrivateMode(true);
                            setSelected(comment);
                            setReply('');
                            setSendError('');
                          }}
                        >
                          {t('رد خاص', 'Private reply')}
                        </button>
                      )
                    )}
                  </li>
                ))}
              </ul>
              {(page > 1 || comments.data.hasMore) && (
                <nav className={styles.views} aria-label={t('صفحات التعليقات', 'Comment pages')}>
                  <button className="btn" disabled={page === 1} onClick={() => setPage(page - 1)}>
                    {t('السابق', 'Previous')}
                  </button>
                  <button
                    className="btn"
                    disabled={!comments.data.hasMore}
                    onClick={() => setPage(page + 1)}
                  >
                    {t('التالي', 'Next')}
                  </button>
                </nav>
              )}
            </>
          )}
        </section>
      )}
      <Dialog
        open={selected !== null}
        onClose={() => {
          if (!busy) setSelected(null);
        }}
        title={privateMode ? t('رد خاص', 'Private reply') : t('رد علني', 'Public reply')}
      >
        {selected && (
          <form
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              if (sending.current || !reply.trim()) return;
              sending.current = true;
              setBusy(true);
              setSendError('');
              try {
                await api(
                  '/commerce/social/comments/' +
                    selected.id +
                    (privateMode ? '/private-reply' : '/reply'),
                  {
                    method: 'POST',
                    body: JSON.stringify({ text: reply, confirm: true }),
                  },
                );
                setSelected(null);
                await comments.reload();
              } catch (error) {
                setSendError((error as Error).message);
              } finally {
                sending.current = false;
                setBusy(false);
              }
            }}
          >
            <blockquote dir="auto">{selected.body}</blockquote>
            {privateMode && (
              <p className="notice">
                {t(
                  'يمكن إرسال رسالة خاصة واحدة. المتابعة متاحة بعد رد العميل.',
                  'One private reply can be sent. Follow-up is available after the customer replies.',
                )}
              </p>
            )}
            <label className="field">
              {t('نص الرد', 'Reply text')}
              <textarea
                value={reply}
                required
                maxLength={1000}
                rows={4}
                onChange={(event) => setReply(event.target.value)}
                disabled={busy}
              />
            </label>
            {sendError && (
              <p className="notice error" role="alert">
                {sendError}
              </p>
            )}
            <button className="btn btn-primary" disabled={busy || !reply.trim()}>
              {busy
                ? t('جارٍ الإرسال…', 'Sending…')
                : privateMode
                  ? t('إرسال الرد الخاص', 'Send private reply')
                  : t('نشر الرد علنًا', 'Publish public reply')}
            </button>
          </form>
        )}
      </Dialog>
    </main>
  );
}
