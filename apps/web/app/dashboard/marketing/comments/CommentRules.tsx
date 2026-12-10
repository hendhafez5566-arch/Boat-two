'use client';

import Link from 'next/link';

import { useRef, useState } from 'react';
import { useData } from '../../../../components/business/useData';
import { useLocale } from '../../../../components/product/locale';
import { Dialog } from '../../../../components/product/ProductUI';
import { api } from '../../../../lib/api';
import styles from '../marketing.module.css';

type Rule = {
  id: string;
  channel_id: string;
  name: string;
  provider_post_id: string | null;
  keywords: string[];
  exclusions: string[];
  reply: string;
  reply_visibility: 'public' | 'private';
  enabled: boolean;
};
type Channel = { id: string; name: string; type: string; status: string };
type Post = { id: string; name: string; body: string; provider_id: string | null };
type Draft = {
  id?: string;
  channelId: string;
  name: string;
  post: string;
  keywords: string;
  exclusions: string;
  reply: string;
  replyVisibility: 'public' | 'private';
  enabled: boolean;
};
const emptyDraft: Draft = {
  channelId: '',
  name: '',
  post: '',
  keywords: '',
  exclusions: '',
  reply: '',
  replyVisibility: 'public',
  enabled: false,
};
const split = (value: string) => [
  ...new Set(
    value
      .split(/[,،\n]/)
      .map((word) => word.trim())
      .filter(Boolean),
  ),
];
function toDraft(rule: Rule): Draft {
  return {
    id: rule.id,
    channelId: rule.channel_id,
    name: rule.name,
    post: rule.provider_post_id ?? '',
    keywords: rule.keywords.join('\n'),
    exclusions: rule.exclusions.join('\n'),
    reply: rule.reply,
    replyVisibility: rule.reply_visibility ?? 'public',
    enabled: rule.enabled,
  };
}

export function CommentRules({ canSend }: { canSend: boolean }) {
  const { t } = useLocale();
  const rules = useData<Rule[]>('/commerce/social/comment-rules', []);
  const channels = useData<Channel[]>('/channels', []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const accounts = channels.data.filter((channel) =>
    ['facebook', 'instagram'].includes(channel.type),
  );
  const chosen = accounts.find((channel) => channel.id === draft?.channelId);
  const published = useData(
    draft?.channelId
      ? '/commerce/social/index?status=published&limit=100&channelId=' +
          encodeURIComponent(draft.channelId)
      : null,
    { items: [] as Post[] },
  );
  const [providerChannel, setProviderChannel] = useState('');
  const [providerCursors, setProviderCursors] = useState<string[]>([]);
  const pageCursor = providerCursors.at(-1);
  const providerPath =
    providerChannel && providerChannel === draft?.channelId
      ? '/commerce/social/channels/' +
        encodeURIComponent(providerChannel) +
        '/provider-posts' +
        (pageCursor ? '?' + new URLSearchParams({ after: pageCursor }) : '')
      : null;
  const providerPosts = useData(providerPath, {
    items: [] as { id: string; label: string }[],
    nextCursor: null as string | null,
  });
  const patch = (fields: Partial<Draft>) =>
    setDraft((current) => current && { ...current, ...fields });
  function open(rule?: Rule) {
    setDraft(rule ? toDraft(rule) : emptyDraft);
    setStep(0);
    setProviderChannel('');
    setProviderCursors([]);
    setError('');
  }
  async function save(candidate: Draft) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api('/commerce/social/comment-rules' + (candidate.id ? '/' + candidate.id : ''), {
        method: candidate.id ? 'PATCH' : 'POST',
        body: JSON.stringify({
          channelId: candidate.channelId,
          name: candidate.name,
          ...(candidate.post && { providerPostId: candidate.post }),
          keywords: split(candidate.keywords),
          exclusions: split(candidate.exclusions),
          reply: candidate.reply,
          replyVisibility: candidate.replyVisibility,
          enabled: candidate.enabled,
        }),
      });
      setDraft(null);
      await rules.reload();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const steps = [
    t('القناة والمنشور', 'Channel and post'),
    t('شروط التشغيل', 'Trigger conditions'),
    t('إجراء الرد', 'Reply action'),
    t('المراجعة', 'Review'),
  ];
  const canContinue =
    draft &&
    (step === 0
      ? chosen && draft.name.trim() && (!draft.post || /^\d+(?:_\d+)?$/.test(draft.post))
      : step === 1
        ? [split(draft.keywords), split(draft.exclusions)].every(
            (values) => values.length <= 20 && values.every((word) => word.length <= 100),
          )
        : step === 2
          ? draft.reply.trim()
          : !draft.enabled || (canSend && chosen?.status === 'active'));
  return (
    <section className={styles.panel}>
      <header className={styles.heading}>
        <h2>{t('قواعد الرد التلقائي', 'Automatic reply rules')}</h2>
        <button
          className="btn btn-primary"
          onClick={() => open()}
          disabled={channels.loading || Boolean(channels.error) || !accounts.length}
        >
          {t('إنشاء قاعدة', 'Create rule')}
        </button>
      </header>
      {!channels.loading && !channels.error && !accounts.length && (
        <p className="notice">
          {t(
            'إنشاء القاعدة يحتاج ربط صفحة فيسبوك أو حساب إنستجرام احترافي أولًا.',
            'To create a rule, connect a Facebook Page or Instagram professional account first.',
          )}{' '}
          <Link href="/dashboard/channels">{t('قنوات الاتصال', 'Channels')}</Link>
        </p>
      )}
      {(rules.error || channels.error) && (
        <div role="alert" className="notice error">
          {t('تعذر تحميل القواعد أو الحسابات.', 'Could not load rules or accounts.')}
          <button
            className="btn"
            onClick={() => void Promise.all([rules.reload(), channels.reload()])}
          >
            {t('إعادة المحاولة', 'Retry')}
          </button>
        </div>
      )}
      {error && !draft && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {rules.loading ? (
        <p role="status">{t('جارٍ تحميل القواعد…', 'Loading rules…')}</p>
      ) : (
        !rules.error &&
        (rules.data.length === 0 ? (
          <p className="muted">
            {t('لا توجد قواعد رد تلقائي.', 'There are no automatic reply rules.')}
          </p>
        ) : (
          <ul className={styles.rows}>
            {rules.data.map((rule) => (
              <li className={styles.panel} key={rule.id}>
                <header className={styles.heading}>
                  <div>
                    <strong>{rule.name}</strong>
                    <small>{rule.enabled ? t('مفعّلة', 'Enabled') : t('متوقفة', 'Paused')}</small>
                  </div>
                  <div className={styles.views}>
                    <button className="btn" disabled={busy} onClick={() => open(rule)}>
                      {t('تعديل', 'Edit')}
                    </button>
                    {rule.enabled && (
                      <button
                        className="btn"
                        disabled={busy}
                        onClick={() => void save({ ...toDraft(rule), enabled: false })}
                      >
                        {t('إيقاف', 'Pause')}
                      </button>
                    )}
                  </div>
                </header>
              </li>
            ))}
          </ul>
        ))
      )}
      <Dialog
        open={draft !== null}
        onClose={() => {
          if (!busy) setDraft(null);
        }}
        title={steps[step]}
      >
        {draft && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canContinue) return;
              if (step < 3) setStep(step + 1);
              else void save(draft);
            }}
          >
            {error && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            {step === 0 && (
              <>
                <label className="field">
                  {t('اسم القاعدة', 'Rule name')}
                  <input
                    required
                    maxLength={120}
                    value={draft.name}
                    onChange={(event) => patch({ name: event.target.value })}
                  />
                </label>
                <label className="field">
                  {t('الحساب', 'Account')}
                  <select
                    required
                    value={draft.channelId}
                    onChange={(event) => {
                      setProviderChannel('');
                      setProviderCursors([]);
                      patch({ channelId: event.target.value, post: '' });
                    }}
                  >
                    <option value="">{t('اختر الحساب', 'Choose an account')}</option>
                    {accounts.map((channel) => (
                      <option key={channel.id} value={channel.id}>
                        {channel.name} · {channel.type === 'facebook' ? 'Facebook' : 'Instagram'}
                      </option>
                    ))}
                  </select>
                </label>
                {chosen?.status === 'active' && (
                  <button
                    className="btn"
                    type="button"
                    disabled={!!providerPath && providerPosts.loading}
                    onClick={() => {
                      if (providerPath) void providerPosts.reload();
                      else setProviderChannel(chosen.id);
                    }}
                  >
                    {t('جلب المنشورات من Meta', 'Load posts from Meta')}
                  </button>
                )}
                {providerPath && providerPosts.error && (
                  <p className="notice error" role="alert">
                    {providerPosts.error}
                  </p>
                )}
                {providerPath &&
                  providerPosts.loadedPath === providerPath &&
                  providerPosts.data.items.length > 0 && (
                    <label className="field">
                      {t('اختيار منشور من Meta', 'Select a Meta post')}
                      <select
                        value={
                          providerPosts.data.items.some((post) => post.id === draft.post)
                            ? draft.post
                            : ''
                        }
                        onChange={(event) => patch({ post: event.target.value })}
                      >
                        <option value="">{t('اختر منشورًا', 'Choose a post')}</option>
                        {providerPosts.data.items.map((post) => (
                          <option value={post.id} key={post.id}>
                            {post.label || post.id}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                {providerPath &&
                  providerPosts.loadedPath === providerPath &&
                  !providerPosts.error && (
                    <div className={styles.views}>
                      {!providerPosts.data.items.length && (
                        <p>
                          {t('لا توجد منشورات في هذه الصفحة.', 'There are no posts on this page.')}
                        </p>
                      )}
                      <button
                        type="button"
                        className="btn"
                        disabled={!providerCursors.length || providerPosts.loading}
                        onClick={() => setProviderCursors(providerCursors.slice(0, -1))}
                      >
                        {t('المنشورات السابقة', 'Previous posts')}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={!providerPosts.data.nextCursor || providerPosts.loading}
                        onClick={() => {
                          if (providerPosts.data.nextCursor)
                            setProviderCursors([...providerCursors, providerPosts.data.nextCursor]);
                        }}
                      >
                        {t('المنشورات التالية', 'Next posts')}
                      </button>
                    </div>
                  )}
                {chosen && (
                  <label className="field">
                    {t('معرّف المنشور لدى Meta، اختياري', 'Meta post ID, optional')}
                    <input
                      dir="ltr"
                      maxLength={100}
                      value={draft.post}
                      list="marketing-rule-posts"
                      onChange={(event) => patch({ post: event.target.value.trim() })}
                    />
                    <datalist id="marketing-rule-posts">
                      {published.data.items
                        .filter((post) => post.provider_id)
                        .map((post) => (
                          <option key={post.id} value={post.provider_id!}>
                            {post.name || post.body}
                          </option>
                        ))}
                    </datalist>
                    <small>
                      {t(
                        'اتركه فارغًا للتعليقات المؤهلة على أي منشور لهذا الحساب.',
                        'Leave blank for eligible comments on any post on this account.',
                      )}
                    </small>
                  </label>
                )}
              </>
            )}
            {step === 1 && (
              <>
                <label className="field">
                  {t('الكلمات أو العبارات المطلوبة', 'Matching words or phrases')}
                  <textarea
                    value={draft.keywords}
                    maxLength={2019}
                    rows={4}
                    onChange={(event) => patch({ keywords: event.target.value })}
                  />
                  <small>
                    {t(
                      'عبارة في كل سطر. اتركها فارغة للعمل مع أي تعليق.',
                      'One phrase per line. Leave blank to match any comment.',
                    )}
                  </small>
                </label>
                <label className="field">
                  {t('كلمات الاستثناء', 'Excluded phrases')}
                  <textarea
                    value={draft.exclusions}
                    maxLength={2019}
                    rows={3}
                    onChange={(event) => patch({ exclusions: event.target.value })}
                  />
                </label>
              </>
            )}
            {step === 2 && (
              <>
                <label className="field">
                  {t('طريقة الرد', 'Reply visibility')}
                  <select
                    value={draft.replyVisibility}
                    onChange={(event) =>
                      patch({
                        replyVisibility: event.target.value === 'private' ? 'private' : 'public',
                      })
                    }
                  >
                    <option value="public">{t('رد علني', 'Public reply')}</option>
                    <option value="private">{t('رسالة خاصة', 'Private reply')}</option>
                  </select>
                </label>
                <label className="field">
                  {t('نص الرد', 'Reply text')}
                  <textarea
                    required
                    value={draft.reply}
                    maxLength={1000}
                    rows={4}
                    onChange={(event) => patch({ reply: event.target.value })}
                  />
                </label>
              </>
            )}
            {step === 3 && (
              <>
                <div className="notice">
                  <strong>
                    {draft.name} · {chosen?.name}
                  </strong>
                  <p>
                    {draft.replyVisibility === 'private'
                      ? t('رسالة خاصة واحدة', 'One private reply')
                      : t('رد علني', 'Public reply')}
                  </p>
                  <p dir="auto">{draft.reply}</p>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    disabled={!canSend || chosen?.status !== 'active'}
                    onChange={(event) => patch({ enabled: event.target.checked })}
                  />{' '}
                  {t(
                    'تفعيل القاعدة بعد التحقق من صلاحية Meta',
                    'Enable after checking the Meta permission',
                  )}
                </label>
                {!canSend && (
                  <p className="muted">
                    {t(
                      'الإرسال الخارجي معطّل. يمكنك حفظ القاعدة وهي متوقفة.',
                      'External sending is disabled. You can save this rule paused.',
                    )}
                  </p>
                )}
              </>
            )}
            <footer className={styles.views}>
              {step > 0 && (
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() => setStep(step - 1)}
                >
                  {t('رجوع', 'Back')}
                </button>
              )}
              <button className="btn btn-primary" disabled={busy || !canContinue}>
                {step === 3 ? t('حفظ القاعدة', 'Save rule') : t('التالي', 'Continue')}
              </button>
            </footer>
          </form>
        )}
      </Dialog>
    </section>
  );
}
