'use client';
import { Button, LoadingState } from '../../../../../components/product/ProductUI';
import { useTransientNotice } from '../../../../../components/product/useTransientNotice';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { api } from '../../../../../lib/api';
import { useLocale } from '../../../../../components/product/locale';
import { channelHref } from '../../../../../lib/channel-context';
import styles from './telegram.module.css';
import ChannelLogo from '../../../../../components/product/ChannelLogo';
import { NavIcon } from '../../../../../components/product/NavIcon';
import shared from '../../../../../components/product/meta-connection-page.module.css';

type Bot = {
  id: string;
  type: string;
  name: string;
  external_id: string;
  status: string;
  settings?: Record<string, unknown>;
  connectionHealth?: { state: string; reason: string; checkedAt: string | null };
};

export default function TelegramConnection() {
  const { t } = useLocale();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedId, setSavedId] = useState('');
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [manageError, setManageError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState('');
  useTransientNotice(notice===t('تم ربط البوت.', 'Bot connected.')?notice:null,()=>setNotice(''));
  const [search, setSearch] = useState('');
  const reload = useCallback(async () => {
    setManageError('');
    try {
      const channels = await api<Bot[]>('/channels');
      setBots(channels.filter((channel) => channel.type === 'telegram'));
    } catch (cause) {
      setManageError((cause as Error).message);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  async function sync(targets: Bot[]) {
    if (!targets.length) {
      setNotice(t('لا توجد بوتات متاحة للتحقق.', 'No bots available to check.'));
      return;
    }
    setSyncing(true);
    setManageError('');
    setNotice('');
    try {
      let failures = 0;
      for (const bot of targets) {
        try {
          const health = await api<NonNullable<Bot['connectionHealth']>>(
            `/channels/${bot.id}/verify`,
            { method: 'POST' },
          );
          setBots(
            (rows) =>
              rows?.map((row) =>
                row.id === bot.id ? { ...row, connectionHealth: health } : row,
              ) ?? null,
          );
          if (health.reason !== 'telegram_webhook_verified') failures++;
        } catch {
          failures++;
        }
      }
      setNotice(
        t(
          `تم التحقق من ${targets.length} بوت. يحتاج ${failures} إلى مراجعة.`,
          `Checked ${targets.length} bots. ${failures} need attention.`,
        ),
      );
    } finally {
      setSyncing(false);
    }
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ id: string; webhookReady: boolean }>(
        '/channels/telegram/connect',
        {
          method: 'POST',
          body: JSON.stringify({ botToken: token.trim() }),
        },
      );
      setToken('');
      setSavedId(result.id);
      setNotice(
        result.webhookReady
          ? t('تم ربط البوت.', 'Bot connected.')
          : t(
              'تم حفظ البوت. أعد تسجيل Webhook من إعداداته.',
              'Bot saved. Retry webhook registration in its settings.',
            ),
      );
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className={`stack ${shared.page}`}>
      <nav aria-label={t('مسار الصفحة', 'Breadcrumb')}>
        <Link href="/dashboard/channels">{t('ربط الحساب', 'Connect Account')}</Link> / Telegram
      </nav>
      <header className={shared.heading}><span className={shared.brandIcon} data-platform="telegram"><ChannelLogo id="telegram"/></span><div className={shared.headingCopy}>
          <h1>{t('ربط بوت Telegram', 'Telegram Bot Connection')}</h1>
          <p>
            {t(
              'اربط بوتات Telegram وأدرها لأتمتة المحادثات والرسائل.',
              'Connect and manage your Telegram bots for automation and messaging.',
            )}
          </p>
        </div>
      </header>
      <div className={styles.layout}>
        <section className={`card ${styles.onboarding}`}>
 
          <header className={styles.intro}>
            <h2>{t('اربط بوت Telegram الخاص بك', 'Connect Your Telegram Bot')}</h2>
            <p>
              {t(
                'اربط بوتك بخطوات بسيطة.',
                'Connect your Telegram bot in just a few simple steps.',
              )}
            </p>
          </header>
          <ol className={styles.steps}>
            <li>
              {t(
                'أنشئ بوتًا على Telegram باستخدام @BotFather.',
                'Create a bot on Telegram using @BotFather.',
              )}
            </li>
            <li>
              {t('انسخ رمز البوت من BotFather.', 'Copy the bot token provided by BotFather.')}
            </li>
            <li>{t('أدخل الرمز ثم اضغط ربط البوت.', 'Enter the token and connect your bot.')}</li>
          </ol>
          {savedId ? (
            <div className="notice">
              <Button  type="button" onClick={() => setSavedId('')}>
                {t('ربط بوت آخر', 'Connect another bot')}
              </Button>
            </div>
          ) : (
            <form className="stack" onSubmit={connect}>
              <label className="field">
                {t('رمز البوت', 'Bot Token')}
                <input
                  type="password"
                  name="botToken"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  required
                  autoComplete="new-password"
                  dir="ltr"
                  pattern="[0-9]{5,20}:[A-Za-z0-9_\-]{20,100}"
                  disabled={busy}
                />
              </label>
              <p className="muted">
                {t(
                  'الصق الرمز الذي حصلت عليه من @BotFather.',
                  'Paste the bot token you received from @BotFather.',
                )}
              </p>
              {error && (
                <p className="notice error" role="alert">
                  {error}
                </p>
              )}
              <Button variant="primary" disabled={busy}>
                <NavIcon name="plus"/>{busy ? t('جارٍ الربط…', 'Connecting…') : t('ربط البوت', 'Connect Bot')}
              </Button>
            </form>
          )}
          <aside className={styles.guide}>
            <h3>{t('أول مرة تربط بوت؟', 'New to Telegram bots?')}</h3>
            <p>
              {t(
                'تعرّف على إنشاء بوت وإدارة رمزه باستخدام BotFather.',
                'Create a bot and manage its token with BotFather.',
              )}
            </p>
            <a
              className="btn"
              href="https://core.telegram.org/bots/features#botfather"
              target="_blank"
              rel="noreferrer"
            >
              <NavIcon name="question"/>{t('دليل Telegram', 'Telegram guide')}
            </a>
          </aside>
        </section>
        <section className="card stack" aria-labelledby="telegram-connected">
          <div className={styles.listHeader}>
            <header>
              <h2 id="telegram-connected">{t('البوتات المتصلة', 'Connected Bots')}</h2>
              <p>
                {t(
                  'إدارة بوتات Telegram والتحقق من الاتصال.',
                  'Manage and verify your Telegram bots.',
                )}
              </p>
            </header>
            <div className="form-actions">
              <input
                type="search"
                aria-label={t('بحث عن بوت', 'Search bots')}
                placeholder={t('بحث عن بوت…', 'Search bots…')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <Button
                
                disabled={syncing || !bots}
                onClick={() => void sync(bots?.filter((bot) => bot.status === 'active') ?? [])}
              >
                <NavIcon name="refresh"/>{syncing
                  ? t('جارٍ التحقق…', 'Checking…')
                  : t('التحقق من كل البوتات', 'Check all bots')}
              </Button>
            </div>
          </div>
          {notice && <p role="status">{notice}</p>}
          {manageError && (
            <div role="alert">
              {manageError}{' '}
              <Button  onClick={() => void reload()}>
                {t('إعادة المحاولة', 'Retry')}
              </Button>
            </div>
          )}
          {!bots && !manageError && <LoadingState>{t('جارٍ التحميل…', 'Loading…')}</LoadingState>}
          {bots?.length === 0 && <p>{t('لا توجد بوتات Telegram.', 'No Telegram bots found.')}</p>}
          {bots?.length ? (
            <div className={styles.table}>
              <table>
                <thead>
                  <tr>
                    <th>{t('البوت', 'Bot')}</th>
                    <th>{t('الاتصال وWebhook', 'Connection & webhook')}</th>
                    <th>{t('الإجراءات', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {bots
                    .filter((bot) =>
                      `${bot.name} ${bot.external_id}`
                        .toLowerCase()
                        .includes(search.trim().toLowerCase()),
                    )
                    .map((bot) => (
                      <tr key={bot.id}>
                        <td>
                          <strong>{bot.name}</strong>
                          <br />
                          <bdi>{bot.external_id}</bdi>
                        </td>
                        <td>
                          {bot.status !== 'active'
                            ? t('متوقف', 'Disabled')
                            : bot.connectionHealth?.reason === 'telegram_webhook_verified'
                              ? t('متصل حسب آخر تحقق', 'Connected at last check')
                              : t('يتطلب التحقق', 'Verification required')}
                          <br />
                          {bot.connectionHealth?.reason === 'telegram_webhook_not_configured'
                            ? t(
                                'Webhook غير مهيأ لهذا الحساب',
                                'Webhook does not point to this account',
                              )
                            : bot.connectionHealth?.reason === 'telegram_webhook_verified'
                              ? t('عنوان Webhook مؤكد', 'Webhook URL verified')
                              : t(
                                  'تحقق من الاتصال لفحص Webhook',
                                  'Check connection to verify webhook',
                                )}
                        </td>
                        <td>
                          <div className="form-actions">
                            <Button
                              
                              disabled={syncing || bot.status !== 'active'}
                              onClick={() => void sync([bot])}
                            >
                              <NavIcon name="shield"/>{t('تحقق من الاتصال', 'Check connection')}
                            </Button>
                            <Link className="btn" href={channelHref('/dashboard/flows', bot.id)}>
                              <NavIcon name="agents"/>{t('مدير البوت', 'Bot Manager')}
                            </Link>
                          </div>
                          <Link className="btn" href={'/dashboard/channels?manage='+encodeURIComponent(bot.id)}><NavIcon name="settings"/>{t('إدارة القناة','Manage channel')}</Link>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}
