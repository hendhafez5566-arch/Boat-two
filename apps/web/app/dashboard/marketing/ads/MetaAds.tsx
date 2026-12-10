'use client';

import { useRef, useState } from 'react';
import { useData } from '../../../../components/business/useData';
import { useLocale } from '../../../../components/product/locale';
import { api } from '../../../../lib/api';
import styles from '../marketing.module.css';

const base = '/commerce/social/meta-ads';
type Account = { id: string; name: string; provider_id: string; currency: string };
type Ad = {
  id: string;
  name: string;
  effectiveStatus: string;
  campaignId: string | null;
  objective: string | null;
  reviewFeedback?: unknown;
  flowId: string | null;
};
type Metric = {
  adId: string;
  adName: string;
  spend: string | null;
  impressions: string | null;
  reach: string | null;
  clicks: string | null;
  actions: { type: string; value: string }[] | null;
};

export function MetaAds() {
  const { t } = useLocale();
  const connection = useData(base + '/accounts', {
    accounts: [] as Account[],
    externalWritesEnabled: false,
    oauthEnabled: false,
  });
  const flows = useData<{ id: string; name: string; is_component?: boolean }[]>('/flows', []);
  const [oauthCursor, setOauthCursor] = useState('');
  const oauth = useData(
    connection.data.oauthEnabled
      ? base +
          '/oauth/accounts' +
          (oauthCursor ? '?' + new URLSearchParams({ after: oauthCursor }) : '')
      : null,
    {
      items: [] as { id: string; name: string; currency: string }[],
      sessionId: null as string | null,
      nextCursor: null as string | null,
    },
  );
  const [providerAccount, setProviderAccount] = useState('');
  const [account, setAccount] = useState('');
  const [kind, setKind] = useState<'ads' | 'campaigns'>('ads');
  const [cursors, setCursors] = useState<string[]>([]);
  const [insights, setInsights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const chosen = connection.data.accounts.find((row) => row.id === account);
  const path = chosen ? base + '/accounts/' + chosen.id : null;
  const health = useData(path ? path + '/health' : null, {
    status: '',
    expiresAt: null as string | null,
    canManage: false,
  });
  const cursor = cursors.at(-1);
  const objectPath =
    path && !insights
      ? path + '/objects?' + new URLSearchParams({ kind, ...(cursor && { after: cursor }) })
      : null;
  const insightPath = path && insights ? path + '/insights' : null;
  const objects = useData(objectPath, { items: [] as Ad[], nextCursor: null as string | null });
  const report = useData(insightPath, { items: [] as Metric[], currency: '', partial: false });

  async function run(fn: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel}>
      <h2>{t('الحسابات والإعلانات المرتبطة', 'Connected Meta accounts and ads')}</h2>
      <button
        className="btn btn-primary"
        type="button"
        disabled={busy || !connection.data.oauthEnabled}
        onClick={() =>
          void run(async () => {
            const result = await api<{ authorizeUrl: string }>('/channels/meta/start', {
              method: 'POST',
              body: JSON.stringify({ kind: 'ads' }),
            });
            window.location.assign(result.authorizeUrl);
          })
        }
      >
        {t('الربط أو إعادة الاتصال عبر Facebook', 'Connect or reconnect with Facebook')}
      </button>
      {!connection.loading && !connection.data.oauthEnabled && (
        <p className="notice">
          {t(
            'الربط عبر Facebook يحتاج تهيئة تطبيق Meta وموافقاته.',
            'Facebook connection requires Meta app configuration and approved permissions.',
          )}
        </p>
      )}
      {(oauth.error || health.error) && (
        <p className="notice error" role="alert">
          {oauth.error || health.error}
        </p>
      )}
      {oauth.data.sessionId && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const record = await api<{ id: string }>(base + '/oauth/attach', {
                method: 'POST',
                body: JSON.stringify({
                  sessionId: oauth.data.sessionId,
                  accountId: providerAccount,
                }),
              });
              setProviderAccount('');
              setOauthCursor('');
              await Promise.all([connection.reload(), oauth.reload()]);
              setAccount(record.id);
              setCursors([]);
            });
          }}
        >
          <label className="field">
            {t('الحسابات المتاحة من Meta', 'Available Meta ad accounts')}
            <select
              required
              value={providerAccount}
              onChange={(event) => setProviderAccount(event.target.value)}
            >
              <option value="">{t('اختر حسابًا', 'Choose an account')}</option>
              {oauth.data.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.currency}
                </option>
              ))}
            </select>
          </label>
          {!oauth.loading && !oauth.data.items.length && (
            <p className="notice">
              {t(
                'لا توجد حسابات قابلة للإدارة في هذه الصفحة.',
                'No manageable ad accounts on this page.',
              )}
            </p>
          )}
          <div className={styles.views}>
            <button
              className="btn btn-primary"
              disabled={busy || oauth.loading || !providerAccount}
            >
              {t('اربط الحساب المختار', 'Connect selected account')}
            </button>
            {oauthCursor && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setProviderAccount('');
                  setOauthCursor('');
                }}
              >
                {t('الصفحة الأولى', 'First page')}
              </button>
            )}
            {oauth.data.nextCursor && (
              <button
                type="button"
                className="btn"
                disabled={oauth.loading}
                onClick={() => {
                  setProviderAccount('');
                  setOauthCursor(oauth.data.nextCursor!);
                }}
              >
                {t('المزيد', 'More')}
              </button>
            )}
          </div>
        </form>
      )}
      <details>
        <summary>{t('ربط يدوي متقدم', 'Advanced manual connection')}</summary>
        <form
          className="stack"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const input = new FormData(form);
            void run(async () => {
              const record = await api<{ id: string }>(base + '/accounts', {
                method: 'POST',
                body: JSON.stringify({
                  accountId: input.get('accountId'),
                  token: input.get('token'),
                }),
              });
              form.reset();
              await connection.reload();
              setAccount(record.id);
              setCursors([]);
            });
          }}
        >
          <label className="field">
            {t('معرّف الحساب الإعلاني بالأرقام', 'Numeric ad account ID')}
            <input name="accountId" required pattern="[0-9]{1,32}" inputMode="numeric" />
          </label>
          <label className="field">
            {t('رمز وصول Meta لهذا التطبيق', 'Meta access token for this app')}
            <input
              type="password"
              name="token"
              required
              autoComplete="new-password"
              maxLength={4096}
            />
          </label>
          <button className="btn btn-primary" disabled={busy}>
            {t('تحقّق واربط الحساب', 'Verify and connect')}
          </button>
        </form>
      </details>
      {(error || connection.error) && (
        <p className="notice error" role="alert">
          {error || connection.error}
        </p>
      )}
      {!connection.data.externalWritesEnabled && (
        <p className="notice">
          {t(
            'تغييرات الإعلان الخارجية معطّلة في هذه البيئة.',
            'External ad changes are disabled in this environment.',
          )}
        </p>
      )}
      {!!connection.data.accounts.length && (
        <label className="field">
          {t('الحساب المرتبط', 'Connected account')}
          <select
            value={account}
            onChange={(e) => {
              setAccount(e.target.value);
              setCursors([]);
              setError('');
            }}
          >
            <option value="">{t('اختر حسابًا', 'Choose an account')}</option>
            {connection.data.accounts.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} · {row.currency}
              </option>
            ))}
          </select>
        </label>
      )}
      {path && (
        <>
          {health.loadedPath === path + '/health' && (
            <p role="status">
              {health.data.status === 'granted'
                ? health.data.canManage
                  ? t('متصل · إدارة الإعلانات', 'Connected · Manage ads')
                  : t('متصل · قراءة فقط', 'Connected · Read only')
                : t(
                    'تعذر تأكيد الاتصال. أعد الربط عبر Facebook.',
                    'Connection could not be verified. Reconnect with Facebook.',
                  )}
            </p>
          )}
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => {
              if (
                !window.confirm(
                  t('هل تريد فصل هذا الحساب عن Bot Two؟', 'Disconnect this account from Bot Two?'),
                )
              )
                return;
              void run(async () => {
                await api(path, { method: 'DELETE' });
                setAccount('');
                await connection.reload();
              });
            }}
          >
            {t('فصل الحساب', 'Disconnect account')}
          </button>
          <div className={styles.views}>
            <button
              className="btn"
              type="button"
              aria-pressed={!insights && kind === 'ads'}
              onClick={() => {
                setKind('ads');
                setInsights(false);
                setCursors([]);
              }}
            >
              {t('الإعلانات', 'Ads')}
            </button>
            <button
              className="btn"
              type="button"
              aria-pressed={!insights && kind === 'campaigns'}
              onClick={() => {
                setKind('campaigns');
                setInsights(false);
                setCursors([]);
              }}
            >
              {t('الحملات', 'Campaigns')}
            </button>
            <button
              className="btn"
              type="button"
              aria-pressed={insights}
              onClick={() => setInsights(true)}
            >
              {t('نتائج آخر 30 يومًا', 'Last 30 days results')}
            </button>
          </div>
          {(insights ? report.loading : objects.loading) && (
            <p role="status">{t('جارٍ تحميل بيانات Meta…', 'Loading Meta data…')}</p>
          )}
          {(insights ? report.error : objects.error) && (
            <p className="notice error" role="alert">
              {insights ? report.error : objects.error}
            </p>
          )}
          {!insights && objects.loadedPath === objectPath && !objects.error && (
            <>
              {!objects.data.items.length && (
                <p>{t('لا توجد نتائج من Meta.', 'No objects returned by Meta.')}</p>
              )}
              <ul className={styles.rows}>
                {objects.data.items.map((row) => (
                  <li className={styles.panel} key={row.id}>
                    <strong>{row.name || row.id}</strong>
                    <p>
                      {row.effectiveStatus || '—'} · {row.campaignId || row.objective || row.id}
                    </p>
                    {row.reviewFeedback != null && (
                      <details>
                        <summary>{t('ملاحظات مراجعة Meta', 'Meta review feedback')}</summary>
                        <p>{JSON.stringify(row.reviewFeedback)}</p>
                      </details>
                    )}
                    {kind === 'ads' && (
                      <>
                        <label className="field">
                          {t('ربط تدفق', 'Link a flow')}
                          <select
                            value={row.flowId || ''}
                            disabled={busy || flows.loading || !!flows.error}
                            onChange={(e) => {
                              const flowId = e.target.value || null;
                              void run(async () => {
                                await api(path + '/ads/' + row.id + '/flow', {
                                  method: 'POST',
                                  body: JSON.stringify({ flowId }),
                                });
                                await objects.reload();
                              });
                            }}
                          >
                            <option value="">{t('بدون تدفق', 'No flow')}</option>
                            {flows.data
                              .filter((flow) => !flow.is_component)
                              .map((flow) => (
                                <option key={flow.id} value={flow.id}>
                                  {flow.name}
                                </option>
                              ))}
                          </select>
                        </label>
                        {connection.data.externalWritesEnabled &&
                          (['ACTIVE', 'PAUSED'] as const).map((status) => (
                            <button
                              key={status}
                              className="btn"
                              disabled={busy}
                              onClick={() => {
                                if (
                                  !window.confirm(
                                    status === 'ACTIVE'
                                      ? t(
                                          'استئناف الإعلان قد يترتب عليه إنفاق لدى Meta. متابعة؟',
                                          'Resuming may incur Meta ad spend. Continue?',
                                        )
                                      : t('إيقاف الإعلان لدى Meta؟', 'Pause this ad on Meta?'),
                                  )
                                )
                                  return;
                                void run(async () => {
                                  await api(path + '/ads/' + row.id + '/status', {
                                    method: 'POST',
                                    body: JSON.stringify({ status, confirm: true }),
                                  });
                                  await objects.reload();
                                });
                              }}
                            >
                              {status === 'ACTIVE' ? t('استئناف', 'Resume') : t('إيقاف', 'Pause')}
                            </button>
                          ))}
                      </>
                    )}
                  </li>
                ))}
              </ul>
              <div className={styles.views}>
                <button
                  className="btn"
                  disabled={!cursors.length}
                  onClick={() => setCursors(cursors.slice(0, -1))}
                >
                  {t('السابق', 'Previous')}
                </button>
                <button
                  className="btn"
                  disabled={!objects.data.nextCursor}
                  onClick={() => {
                    if (objects.data.nextCursor) setCursors([...cursors, objects.data.nextCursor]);
                  }}
                >
                  {t('التالي', 'Next')}
                </button>
              </div>
            </>
          )}
          {insights && report.loadedPath === insightPath && !report.error && (
            <>
              {report.data.partial && (
                <p className="notice">
                  {t(
                    'تعرض القائمة أول 100 نتيجة من Meta.',
                    'Showing the first 100 results from Meta.',
                  )}
                </p>
              )}
              {!report.data.items.length && (
                <p>
                  {t(
                    'لا توجد نتائج متاحة لهذه الفترة.',
                    'No results are available for this period.',
                  )}
                </p>
              )}
              <ul className={styles.rows}>
                {report.data.items.map((row) => (
                  <li className={styles.panel} key={row.adId}>
                    <strong>{row.adName || row.adId}</strong>
                    <p>
                      {t('الإنفاق', 'Spend')}{' '}
                      {row.spend === null ? '—' : row.spend + ' ' + report.data.currency} ·{' '}
                      {t('الوصول', 'Reach')} {row.reach ?? '—'} · {t('الظهور', 'Impressions')}{' '}
                      {row.impressions ?? '—'} · {t('النقرات', 'Clicks')} {row.clicks ?? '—'}
                    </p>
                    {!!row.actions?.length && (
                      <details>
                        <summary>{t('نتائج Meta', 'Meta actions')}</summary>
                        <ul>
                          {row.actions.map((action) => (
                            <li key={action.type}>
                              {action.type} · {action.value}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
