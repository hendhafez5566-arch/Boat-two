'use client';
import ManagerTools from './ManagerTools';
import ManagerQuickActions from './ManagerQuickActions';
import ManagerTemplates from './ManagerTemplates';
import ManagerSettings from './ManagerSettings';
import { managerError } from './manager-feedback';
import { statusLabel } from '../../../components/product/status';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AccountPanel from '../../../components/workspace/AccountPanel';
import { AccountWorkspaceContext } from '../../../components/product/AccountWorkspaceContext';
import {
  ACCOUNT_GROUPS,
  ACCOUNT_SECTION_LABELS,
  accountSection,
} from '../../../lib/account-sections';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { useData } from '../../../components/business/useData';
import { SearchInput, Button, Dialog } from '../../../components/product/ProductUI';
import { NavIcon } from '../../../components/product/NavIcon';
import ChannelLogo from '../../../components/product/ChannelLogo';
import { useLocale } from '../../../components/product/locale';
import { useChannelContext } from '../../../components/product/useChannelContext';
import { api } from '../../../lib/api';
import { channelHref, matchesFlowChannel } from '../../../lib/channel-context';
import styles from './manager.module.css';

type Channel = {
  id: string;
  name: string;
  type: string;
  status: string;
  external_id?: string;
  settings?: { activeBotFlowId?: string };
};
type Flow = {
  id: string;
  name: string;
  status: 'draft' | 'published';
  published_version: number | null;
  updated_at: string;
  folder_name: string | null;
  channel_ids: string[];
  node_types?: string[];
  triggers: { type: string; keywords?: string[] }[];
};
type InputFlowReport = {
  fields: { key: string; label: string }[];
  records: {
    status: string;
    updatedAt: string;
    contactName: string | null;
    answers: Record<string, unknown>;
  }[];
};
const channelTypes = ['whatsapp', 'telegram', 'facebook', 'instagram', 'web'];

export default function BotManager() {
  const searchQuery = useSearchParams().toString();
  const { t, language } = useLocale();
  const channels = useData<Channel[]>('/channels', []);
  const flows = useData<Flow[]>('/flows', []);
  const workspace = useData<{
    role: string;
    plan?: { plan_name: string; limits: Record<string, number> };
    previewFlowQuotaAvailable?: boolean;
    previewFlowQuotaExpiresAt?: string | null;
  }>('/workspace', { role: '' });
  const canManage = ['owner', 'admin'].includes(workspace.data.role);
  const canOpenSection = (key: string) => canManage || ['bot_reply', 'entry_points'].includes(key);
  function managementLink(href: string, label: string, icon: string, title: string) {
    return canManage ? (
      <Link className="btn" href={href} aria-label={label} title={title}>
        <NavIcon name={icon} />
      </Link>
    ) : (
      <Button type="button"  disabled aria-label={label} title={title}>
        <NavIcon name={icon} />
      </Button>
    );
  }
  const [channelId, setChannelId] = useChannelContext();
  const [section, setSection] = useState('bot_reply');
  const settingsDirty=useRef(false);
  const confirmSettingsLeave=()=>!settingsDirty.current||window.confirm(t('توجد تعديلات غير محفوظة في إعدادات البوت. هل تريد تجاهلها؟','Bot settings have unsaved changes. Discard them?'));
  useEffect(() => {
    const read = () => {
      const next = accountSection(window.location.search);
      if (['autoresponder', 'integrations'].includes(next)) {
        window.location.replace('/dashboard/settings?tab=integrations&action=emailauto-tab');
        return;
      }
      setSection(next);
    };
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [searchQuery]);
  const selectSection = (value: string) => {
    if(value!==section&&!confirmSettingsLeave())return;
    if (['autoresponder', 'integrations'].includes(value)) {
      window.location.assign('/dashboard/settings?tab=integrations&action=emailauto-tab');
      return;
    }
    setSection(value);
    const url = new URL(window.location.href);
    url.searchParams.set('section', value);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  };
  const activeGroup = ACCOUNT_GROUPS.find((group) => group.sections.includes(section));
  const isFlowList = ['bot_reply', 'entry_points'].includes(section);
  const [channelSearch, setChannelSearch] = useState('');
  const [channelType, setChannelType] = useState('all');
  const [search, setSearch] = useState('');
  const [statusFilter,setStatusFilter]=useState('all');
  const [copySearch,setCopySearch]=useState('');
  const [copyTarget,setCopyTarget]=useState('');
  const [folder, setFolder] = useState('*');
  const [sort, setSort] = useState<{ key: 'name' | 'id' | 'updated_at'; ascending: boolean }>({
    key: 'updated_at',
    ascending: false,
  });
  const sortBy = (key: 'name' | 'id' | 'updated_at') =>
    setSort((current) => ({ key, ascending: current.key === key ? !current.ascending : true }));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<Flow | null>(null);
  const [deleting, setDeleting] = useState<Flow | null>(null);
  const [copying, setCopying] = useState<Flow | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const lock = useRef(false);
  const previewLock=useRef(false);
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),4000);return()=>clearTimeout(timer);},[notice]);
  useEffect(()=>{if(!copying){setCopySearch('');setCopyTarget('');}},[copying]);
  useEffect(()=>{const close=(event:PointerEvent)=>{document.querySelectorAll<HTMLDetailsElement>('details.flow-more[open]').forEach(d=>{if(!d.contains(event.target as Node))d.open=false;});};const escape=(event:KeyboardEvent)=>{if(event.key!=='Escape'||document.querySelector('dialog[open]'))return;document.querySelectorAll<HTMLDetailsElement>('details.flow-more[open]').forEach(d=>{d.open=false;d.querySelector('summary')?.focus();});};document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape);};},[]);
  useEffect(() => {
    if (
      !channels.loading &&
      channels.data.length &&
      !new URLSearchParams(window.location.search).has('channelId')
    )
      setChannelId(channels.data[0].id);
  }, [channels.loading, channels.data, setChannelId]);
  const selected = channels.data.find((c) => c.id === channelId);
  const visibleChannels = channels.data.filter(
    (c) =>
      (channelType === 'all' || channelType === c.type) &&
      `${c.name} ${c.external_id ?? ''}`.toLowerCase().includes(channelSearch.toLowerCase()),
  );
  const filtered = flows.data
    .filter(
      (f) =>
        (section === 'entry_points'
          ? f.node_types?.includes('user_input')
          : true) &&
        matchesFlowChannel(f.channel_ids, channelId) &&
        (folder === '*' || (f.folder_name ?? '') === folder) &&
        (statusFilter==='all'||f.status===statusFilter) &&
        `${f.name} ${f.id}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    )
    .sort(
      (a, b) =>
        (sort.ascending ? 1 : -1) *
        a[sort.key].localeCompare(b[sort.key], language, { numeric: true }),
    );
  // Server quotas count all workspace flows, not only the visible channel or folder.
  const flowLimit = workspace.data.plan?.limits?.flows;
  const flowUsed = flows.data.length;
  const flowLimitReached = typeof flowLimit === 'number' && flowLimit >= 0 && flowUsed >= flowLimit;
  const flowNumberFormat = new Intl.NumberFormat(language === 'ar' ? 'ar-EG' : 'en');
  const quotaLabel = flowLimit == null
    ? null
    : flowLimit === -1
      ? t('التدفقات: غير محدود', 'Flows: unlimited')
      : t(
          `التدفقات المستخدمة: ${flowNumberFormat.format(flowUsed)} · حد الباقة: ${flowNumberFormat.format(flowLimit)}`,
          `Flows used: ${flowNumberFormat.format(flowUsed)} · Plan limit: ${flowNumberFormat.format(flowLimit)}`,
        );
  async function activatePreviewFlowQuota() {
    if (previewLock.current || !canManage || !workspace.data.previewFlowQuotaAvailable) return;
    previewLock.current=true;
    setPreviewBusy(true);
    setPreviewError('');
    try {
      await api('/workspace/preview-flow-quota', { method: 'POST' });
      await Promise.all([workspace.reload(), flows.reload()]);
      setNotice(t('تم تفعيل سعة تجربة مؤقتة لـ20 تدفقًا.', 'Temporary 20-flow Preview allowance activated.'));
    } catch (e) {
      setPreviewError(managerError(e, t));
    } finally {
      previewLock.current=false;
      setPreviewBusy(false);
    }
  }
  const folders = [
    ...new Set(flows.data.map((f) => f.folder_name).filter((f): f is string => !!f)),
  ];
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => {
    setPage(1);
  }, [search, folder, channelId, pageSize, section, sort,statusFilter]);

  async function act(run: () => Promise<void>) {
    if (lock.current || !canManage) return;
    lock.current = true;
    document.querySelectorAll<HTMLDetailsElement>('details.flow-more[open]').forEach(d=>{d.open=false;});
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await run();
      setNotice(t('تم حفظ التغييرات.', 'Changes saved.'));
    } catch (e) {
      setError(managerError(e, t));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) {
      setError(t('اختر بوتًا أولًا.', 'Select a bot first.'));
      return;
    }
    const data = new FormData(event.currentTarget);
    if(!String(data.get('name')??'').trim()){setError(t('اكتب اسم التدفق.','Enter a flow name.'));return;}
    void act(async () => {
      const flow = await api<Flow>('/flows', {
        method: 'POST',
        body: JSON.stringify({
          name: String(data.get('name') ?? '').trim(),
          language,
          channelIds: channelId ? [channelId] : [],
          initialNodeType: section === 'entry_points' ? 'user_input' : 'message',
        }),
      });
      window.location.assign(channelHref(`/dashboard/flows/${flow.id}`, channelId));
    });
  }
  async function exportFlow(flow: Flow) {
    const data = await api(`/flows/${flow.id}/export`);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `boat-flow-${flow.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function exportInputFlow(flow: Flow) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const report = await api<InputFlowReport>(`/flows/${flow.id}/input-report`);
      const columns = [
        t('العميل', 'Contact'),
        t('الحالة', 'Status'),
        t('آخر تحديث', 'Updated'),
        ...report.fields.map((field) => field.label),
      ];
      const csvValue = (value: unknown) => {
        const text = value === null || value === undefined ? '' : typeof value==='object'?JSON.stringify(value):String(value);
        const safe=/^[\s]*[=+\-@]|^[\t\r]/.test(text)?"'"+text:text;
        return `"${safe.replaceAll('"', '""')}"`;
      };
      const csv = [
        columns,
        ...report.records.map((record) => [
          record.contactName ?? '',
          record.status,
          record.updatedAt,
          ...report.fields.map((field) => record.answers[field.key]),
        ]),
      ]
        .map((row) => row.map(csvValue).join(','))
        .join('\r\n');
      const url = URL.createObjectURL(
        new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `boat-input-flow-${flow.id}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(t('تم تنزيل تقرير الإجابات المتاحة.', 'Available response report downloaded.'));
    } catch (e) {
      setError(managerError(e, t));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function importFlow(file: File) {
    if (file.size > 1024 * 1024)
      throw new Error(t('حجم الملف يتجاوز 1 ميجابايت.', 'File exceeds 1 MB.'));
    let body: unknown;
    try {
      body = JSON.parse(await file.text());
    } catch {
      throw new Error(t('الملف ليس JSON صالحًا.', 'Invalid JSON file.'));
    }
    const flow = await api<Flow>('/flows/import', { method: 'POST', body: JSON.stringify(body) });
    if (channelId) {
      await api(`/flows/${flow.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ channelIds: [channelId], expectedUpdatedAt: flow.updated_at }),
      });
    }
    window.location.assign(channelHref(`/dashboard/flows/${flow.id}`, channelId));
  }
  return (
    <main className={styles.manager} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <aside className={styles.accounts} aria-label={t('البوتات والحسابات', 'Bots and accounts')}>
        <header>
          <h1>{t('البوتات / الحسابات', 'Bots / Accounts')}</h1>
          <Link href="/dashboard/channels">+ {t('إضافة', 'Add Bot')}</Link>
          {process.env.NEXT_PUBLIC_COMMERCE_CHECKOUT === 'true' && <Link href="/dashboard/commerce/assistant">
            {t('مساعد إعداد البوت', 'Bot setup assistant')}
          </Link>}
        </header>
        <label className={styles.search}>
          <NavIcon name="search" />
          <SearchInput
            value={channelSearch}
            onChange={(e) => setChannelSearch(e.target.value)}
            aria-label={t('بحث في الحسابات', 'Search accounts')}
            placeholder={t('ابحث بالاسم أو الرقم…', 'Search by name or number…')}
          />
        </label>
        <div
          className={styles.channelFilters}
          role="group"
          aria-label={t('تصفية حسب القناة', 'Filter by channel')}
        >
          {['all', ...channelTypes].map((type) => (
            <button
              type="button"
              key={type}
              aria-pressed={channelType === type}
              onClick={() => setChannelType(type)}
              title={type === 'all' ? t('الكل', 'All') : type}
            >
              {type === 'all' ? (
                t('الكل', 'All')
              ) : (
                <span className={styles.channelLogo} data-channel={type}>
                  <ChannelLogo id={type} />
                </span>
              )}
              <small>
                {type === 'all'
                  ? channels.data.length
                  : channels.data.filter((c) => c.type === type).length}
              </small>
            </button>
          ))}
        </div>
        <div className={styles.accountList}>
          {visibleChannels.map((c) => (
            <button
              type="button"
              className={styles.account}
              key={c.id}
              aria-pressed={channelId === c.id}
              onClick={() => {if(c.id!==channelId&&confirmSettingsLeave())setChannelId(c.id);}}
            >
              <span className={styles.avatar} data-channel={c.type}>
                <ChannelLogo id={c.type} />
              </span>
              <span>
                <strong>{c.name}</strong>
                <small dir="ltr">{c.external_id || '—'}</small>
              </span>
            </button>
          ))}
          {channels.loading && (
            <p role="status">{t('جارٍ تحميل الحسابات…', 'Loading accounts…')}</p>
          )}
          {!channels.loading && !visibleChannels.length && (
            <p>{t('لا توجد حسابات مطابقة.', 'No matching accounts.')}</p>
          )}
        </div>
      </aside>
      <div className={styles.workspace}>
        <header className={`${styles.workspaceHeader} workspace-heading`}>
          <span className={styles.avatar} data-channel={selected?.type}>
            <ChannelLogo id={selected?.type || 'web'} />
          </span>
          <div>
            <h2>
              {selected?.name ??
                (channelId
                  ? t('حساب غير متاح', 'Account unavailable')
                  : t('كل الحسابات', 'All accounts'))}
            </h2>
            <p>
              {selected ? (
                <>
                  <span dir="ltr">{selected.external_id || '—'}</span> ·{' '}
                  <span className={styles.accountStatus} data-active={selected.status === 'active'}>
                    {statusLabel(selected.status, t)}
                  </span>
                </>
              ) : (
                t('إدارة الأتمتة والتدفقات', 'Manage automations and flows')
              )}
            </p>
          </div>
          <Button
            type="button"
            
            disabled={!canManage}
            onClick={() => selectSection('settings')}
          >
            <NavIcon name="settings" />
            {t('إعدادات البوت', 'Bot Settings')}
          </Button>
          {section === 'settings' && (
            <Button
              type="button"
              variant="primary"
              disabled={!canManage || !selected}
              onClick={() =>
                (
                  document.getElementById('bot-manager-settings-form') as HTMLFormElement | null
                )?.requestSubmit()
              }
            >
              {t('حفظ مسودة الإعدادات', 'Save settings draft')}
            </Button>
          )}
          <ManagerTools
            flows={flows.data}
            channelId={channelId}
            reload={flows.reload}
            importFile={importFlow}
            disabled={busy || !selected || !canManage}
          />
        </header>
        <nav className={styles.sections} aria-label={t('أقسام الحساب', 'Account sections')}>
          {ACCOUNT_GROUPS.map((group) => (
            <button
              type="button"
              key={group.key}
              disabled={!group.sections.some(canOpenSection)}
              aria-pressed={activeGroup?.key === group.key}
              onClick={() => selectSection(group.sections[0])}
            >
              <NavIcon name={group.icon} />
              {t(group.ar, group.en)}
            </button>
          ))}
        </nav>
        {activeGroup && (
          <nav className={styles.subsections} aria-label={t('وظائف القسم', 'Section tools')}>
            {activeGroup.sections.map((key) => (
              <button
                type="button"
                key={key}
                disabled={!canOpenSection(key)}
                aria-pressed={section === key}
                onClick={() => selectSection(key)}
              >
                {t(...ACCOUNT_SECTION_LABELS[key])}
              </button>
            ))}
          </nav>
        )}
        {!workspace.loading && !canManage && (
          <p className={styles.feedback} role="status">
            {t(
              'عرض للقراءة فقط. إدارة البوت متاحة للمالك والمسؤول.',
              'Read-only view. Bot management is available to owners and admins.',
            )}
          </p>
        )}
        <AccountWorkspaceContext.Provider value={true}>
          {!isFlowList && canManage && (
            <fieldset disabled={!canManage} className={styles.panelSurface}>
              {section === 'settings' ? (
                <ManagerSettings key={channelId} channelId={channelId} canManage={canManage} onDirtyChange={value=>{settingsDirty.current=value;}} />
              ) : section === 'message_templates' && selected?.type === 'whatsapp' ? (
                <ManagerTemplates key={channelId} channelId={channelId} />
              ) : section === 'action_buttons' ? (
                <ManagerQuickActions
                  key={channelId}
                  channelId={channelId}
                  flowQuota={{ used: flowUsed, limit: flowLimit ?? -1 }}
                />
              ) : (
                <AccountPanel
                  key={`${section}:${channelId}`}
                  section={section}
                  channelId={channelId}
                />
              )}
            </fieldset>
          )}
          {isFlowList && (
            <>
              <section
                className={styles.content}
                aria-labelledby="flow-list-title"
                aria-busy={flows.loading}
              >
                <header className={styles.contentHeader}>
                  <div>
                    <h2 id="flow-list-title">
                      {section === 'entry_points'
                        ? t('تدفق إدخال البيانات', 'Input Flow')
                        : t(...ACCOUNT_SECTION_LABELS[section])}
                    </h2>
                    <p>
                      {t(
                        section === 'entry_points'
                          ? 'إدارة تدفقات إدخال البيانات ونقاط الدخول.'
                          : 'إنشاء وإدارة الردود بالكلمات المفتاحية وأتمتة المحادثات.',
                        section === 'entry_points'
                          ? 'Manage input flows for data collection and entry points.'
                          : 'Create and manage keyword based replies and automate conversations.',
                      )}
                    </p>
                  </div>
                  <div className={styles.headerActions}>
                    {section === 'bot_reply' && (
                      <Button
                        type="button"
                        
                        disabled={busy || flows.loading}
                        onClick={() => void flows.reload()}
                        aria-label={t('تحديث التدفقات', 'Refresh flows')}
                      >
                        <NavIcon name="refresh" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="primary"
                      disabled={!selected || busy || !canManage || flowLimitReached}
                      onClick={() => {
                        setError('');
                        setCreating(true);
                      }}
                    >
                      + {t('إنشاء', 'Create')}
                    </Button>
                  </div>
                </header>
                {quotaLabel && (
                  <div className={styles.quotaBar} data-full={flowLimitReached} role="status">
                    <span>
                      <strong dir={language === 'ar' ? 'rtl' : 'ltr'}>{quotaLabel}</strong>
                      {' · '}
                      {t('تشمل كل القنوات والمسودات والتدفقات الفرعية.', 'Includes all channels, drafts and reusable subflows.')}
                    </span>
                    {flowLimitReached && workspace.data.previewFlowQuotaAvailable && (
                      <Button type="button" variant="primary"
                        disabled={previewBusy} onClick={() => void activatePreviewFlowQuota()}>
                        {previewBusy
                          ? t('جارٍ التفعيل…', 'Activating…')
                          : t('تفعيل تجربة 20 تدفقًا لمدة 7 أيام', 'Try 20 flows for 7 days')}
                      </Button>
                    )}
                    {previewError && <span role="alert">{previewError}</span>}
                    {flowLimitReached && (
                      <Link href="/dashboard/subscription?tab=plans" className="btn">
                        {t('عرض الباقات', 'View plans')}
                      </Link>
                    )}
                  </div>
                )}
                {notice && (
                  <p role="status" className={styles.feedback}>
                    {notice}
                  </p>
                )}
                {(error || flows.error || channels.error) && (
                  <p role="alert" className="notice error">
                    {error || flows.error || channels.error} {(flows.error||channels.error)&&<Button type="button"  disabled={flows.loading||channels.loading} onClick={()=>void Promise.all([flows.reload(),channels.reload()])}>{t('إعادة المحاولة','Retry')}</Button>}
                  </p>
                )}
                {channelId && !channels.loading && !selected && (
                  <p role="alert">
                    {t(
                      'الحساب المحدد غير متاح. اختر حسابًا من القائمة.',
                      'The selected account is unavailable. Choose an account from the list.',
                    )}
                  </p>
                )}
                <div className="workbench-metrics bot-manager-metrics">{([['all',t('إجمالي النتائج','Total flows'),flows.data.filter(f=>matchesFlowChannel(f.channel_ids,channelId)&&(section!=='entry_points'||f.node_types?.includes('user_input'))).length],['draft',t('مسودات','Drafts'),flows.data.filter(f=>matchesFlowChannel(f.channel_ids,channelId)&&(section!=='entry_points'||f.node_types?.includes('user_input'))&&f.status==='draft').length],['published',t('منشورة','Published'),flows.data.filter(f=>matchesFlowChannel(f.channel_ids,channelId)&&(section!=='entry_points'||f.node_types?.includes('user_input'))&&f.status==='published').length]] as const).map(([value,label,count])=><div key={value}><small>{label}</small><strong>{flows.loading||flows.error?'—':count}</strong></div>)}</div>
                <div className={styles.filters}>
                  {section === 'bot_reply' && (
                    <select
                      aria-label={t('المجلد', 'Folder')}
                      value={folder}
                      onChange={(e) => setFolder(e.target.value)}
                    >
                      <option value="*">{t('كل المجلدات', 'All Folders')}</option>
                      <option value="">{t('دون مجلد', 'Unfiled')}</option>
                      {folders.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  )}
                  <select aria-label={t('حالة التدفق','Flow status')} value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">{t('كل الحالات','All statuses')}</option><option value="draft">{t('مسودة','Draft')}</option><option value="published">{t('منشور','Published')}</option></select>
                  <label className={styles.search}>
                    <NavIcon name="search" />
                    <SearchInput
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      aria-label={t('البحث في التدفقات', 'Search flows')}
                      placeholder={t('بحث بالاسم أو المعرّف…', 'Search name or ID…')}
                    />
                  </label>
                  <Button  type="button" disabled={!search&&folder==='*'&&statusFilter==='all'} onClick={()=>{setSearch('');setFolder('*');setStatusFilter('all');}}><NavIcon name="filter"/>{t('مسح الفلاتر','Clear filters')}</Button>
                </div>
                <div className={`${styles.tableScroll} product-table-region`} tabIndex={0} role="region" aria-label={t('جدول التدفقات','Flows table')}>
                  <table className={`${styles.table} product-data-table`}>
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        {section === 'bot_reply' && (
                          <th
                            scope="col"
                            aria-sort={
                              sort.key === 'id'
                                ? sort.ascending
                                  ? 'ascending'
                                  : 'descending'
                                : 'none'
                            }
                          >
                            <button onClick={() => sortBy('id')}>
                              {t('المعرّف الفريد', 'Unique ID')} <NavIcon name="sort" />
                            </button>
                          </th>
                        )}
                        <th
                          scope="col"
                          aria-sort={
                            sort.key === 'name'
                              ? sort.ascending
                                ? 'ascending'
                                : 'descending'
                              : 'none'
                          }
                        >
                          <button onClick={() => sortBy('name')}>
                            {section === 'entry_points'
                              ? t('اسم التدفق', 'Flow Name')
                              : t('الاسم المرجعي', 'Reference Name')}{' '}
                            <NavIcon name="sort" />
                          </button>
                        </th>
                        {section === 'bot_reply' && (
                          <th
                            scope="col"
                            aria-sort={
                              sort.key === 'updated_at'
                                ? sort.ascending
                                  ? 'ascending'
                                  : 'descending'
                                : 'none'
                            }
                          >
                            <button onClick={() => sortBy('updated_at')}>
                              {t('آخر تعديل', 'Updated At')} <NavIcon name="sort" />
                            </button>
                          </th>
                        )}
                        <th scope="col">{t('الإجراءات', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((f, index) => (
                        <tr key={f.id}>
                          <td data-label="#">{(currentPage - 1) * pageSize + index + 1}</td>
                          {section === 'bot_reply' && (
                            <td title={f.id} data-label={t('المعرّف الفريد', 'Unique ID')}>
                              <details className="flow-reference"><summary><bdi>{f.id.slice(0,8)}…</bdi></summary><code><bdi>{f.id}</bdi></code></details>
                            </td>
                          )}
                          <td data-label={t('الاسم المرجعي', 'Reference Name')}>
                            <Link
                              className={styles.flowName}
                              href={channelHref(`/dashboard/flows/${f.id}`, channelId)}
                            >
                              {f.name}
                            </Link>
                            {section === 'bot_reply' && (
                              <span
                                className={styles.status}
                                data-live={selected?.settings?.activeBotFlowId === f.id}
                              >
                                {f.status === 'draft'
                                  ? t('مسودة', 'Draft')
                                  : selected?.settings?.activeBotFlowId === f.id
                                    ? selected.status === 'active'
                                      ? t('نشط على القناة', 'Active on channel')
                                      : t('متوقف على القناة', 'Channel paused')
                                    : t('منشور', 'Published')}
                              </span>
                            )}
                          </td>
                          {section === 'bot_reply' && (
                            <td data-label={t('آخر تعديل', 'Updated At')}>
                              <time dateTime={f.updated_at}>
                                {new Date(f.updated_at).toLocaleDateString(
                                  language === 'ar' ? 'ar-EG' : 'en-GB',
                                )}
                              </time>
                            </td>
                          )}
                          <td data-label={t('الإجراءات', 'Actions')}>
                            <div className={styles.actions}>
                              {section === 'entry_points' ? (
                                <>
                                  {managementLink(channelHref(
                                      `/dashboard/flows/${f.id}/input-report?section=entry_points`,
                                      channelId,
                                    ), `${t('التقرير', 'Report')}: ${f.name}`, "eye", t('التقرير', 'Report'))}
                                  <Button
                                    type="button"
                                    
                                    disabled={busy || !canManage}
                                    onClick={() => void exportInputFlow(f)}
                                    aria-label={`${t('تصدير بيانات التدفق', 'Export Flow Data')}: ${f.name}`}
                                    title={t('تصدير بيانات التدفق', 'Export Flow Data')}
                                  >
                                    <NavIcon name="export" />
                                  </Button>
                                  {managementLink(channelHref(
                                      `/dashboard/flows/${f.id}?section=entry_points`,
                                      channelId,
                                    ), `${t('تعديل', 'Edit')}: ${f.name}`, "edit", t('تعديل', 'Edit'))}
                                </>
                              ) : (
                                <>
                              {managementLink(channelHref(`/dashboard/flows/${f.id}`, channelId), `${t('تعديل', 'Edit')}: ${f.name}`, "edit", t('تعديل', 'Edit'))}
                              <details className="flow-more" onToggle={e=>{if(e.currentTarget.open){const current=e.currentTarget;document.querySelectorAll<HTMLDetailsElement>('details.flow-more[open]').forEach(d=>{if(d!==current)d.open=false;});}}}><summary>{t('المزيد','More')}</summary><div>
                              <Button
                                type="button"
                                
                                disabled={busy || !canManage}
                                title={t('نسخ التدفق', 'Duplicate')}
                                aria-label={`${t('نسخ التدفق', 'Duplicate')}: ${f.name}`}
                                onClick={() =>
                                  void act(async () => {
                                    await api(`/flows/${f.id}/duplicate`, { method: 'POST' });
                                    await flows.reload();
                                  })
                                }
                              >
                                <NavIcon name="copy" /> {t('نسخ التدفق','Duplicate')}
                              </Button>

                              <Button
                                type="button"
                                
                                disabled={busy || !canManage}
                                title={t('نسخ إلى بوت آخر', 'Copy to other Bot')}
                                aria-label={`${t('نسخ إلى بوت آخر', 'Copy to other Bot')}: ${f.name}`}
                                onClick={() => {
                                  setError('');
                                  setCopying(f);
                                }}
                              >
                                <NavIcon name="share" /> {t('نسخ لبوت آخر','Copy to another bot')}
                              </Button>
                              <Button
                                type="button"
                                
                                disabled={busy || !canManage}
                                onClick={() => void act(() => exportFlow(f))}
                                aria-label={`${t('تصدير', 'Export')}: ${f.name}`}
                                title={t('تصدير', 'Export')}
                              >
                                <NavIcon name="export" />
                              </Button>

                              <Button
                                type="button"
                                
                                disabled={busy || !canManage}
                                title={t('حذف', 'Delete')}
                                aria-label={`${t('حذف', 'Delete')}: ${f.name}`}
                                onClick={() => {
                                  setError('');
                                  setDeleting(f);
                                }}
                              >
                                <NavIcon name="trash" /> {t('حذف','Delete')}
                              </Button>
                              <Button
                                type="button"
                                
                                disabled={busy || !canManage}
                                title={t('نقل إلى مجلد', 'Move to Folder')}
                                aria-label={`${t('نقل إلى مجلد', 'Move to Folder')}: ${f.name}`}
                                onClick={() => {
                                  setError('');
                                  setMoving(f);
                                }}
                              >
                                <NavIcon name="folder" /> {t('نقل لمجلد','Move to folder')}
                              </Button></div></details>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {!rows.length && (
                        <tr>
                          <td colSpan={section === 'entry_points' ? 3 : 5} className={styles.empty}>
                            {flows.loading
                              ? t('جارٍ تحميل التدفقات…', 'Loading flows…')
                              : flows.error
                                ? t(
                                    'تعذر تحميل التدفقات. أعد المحاولة.',
                                    'Flows could not be loaded. Try again.',
                                  )
                                : t(
                                    'لا توجد تدفقات مطابقة. أنشئ تدفقًا أو غيّر التصفية.',
                                    'No matching flows. Create a flow or change the filters.',
                                  )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <footer className={styles.pagination}>
                  <label>
                    <span className={styles.srOnly}>{t('الصفوف', 'Rows')}</span>
                    <select
                      aria-label={t('الصفوف', 'Rows')}
                      value={pageSize}
                      onChange={(e) => setPageSize(Number(e.target.value))}
                    >
                      {[10, 25, 50, 100].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <span>
                    {filtered.length ? (currentPage - 1) * pageSize + 1 : 0}–
                    {Math.min(currentPage * pageSize, filtered.length)} / {filtered.length}
                  </span>
                  <div>
                    <Button
                      type="button"
                      
                      disabled={currentPage <= 1}
                      onClick={() => setPage(currentPage - 1)}
                    >
                      {t('السابق', 'Previous')}
                    </Button>
                    <span aria-live="polite">
                      {currentPage}
                      <span className={styles.srOnly}> / {pages}</span>
                    </span>
                    <Button
                      type="button"
                      
                      disabled={currentPage >= pages}
                      onClick={() => setPage(currentPage + 1)}
                    >
                      {t('التالي', 'Next')}
                    </Button>
                  </div>
                </footer>
              </section>
            </>
          )}
        </AccountWorkspaceContext.Provider>
      </div>
      <Dialog
        className={styles.managerDialog}
        open={!!copying}
        onClose={() => {
          if (!busy) setCopying(null);
        }}
        title={t('اختيار البوت', 'Bot Selections')}
      >
        {copying && (
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              const target = String(new FormData(e.currentTarget).get('channelId') || '');
              if (!target) return;
              void act(async () => {
                const copy = await api<Flow>(`/flows/${copying.id}/duplicate`, { method: 'POST' });
                try {
                  await api(`/flows/${copy.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      channelIds: [target],
                      expectedUpdatedAt: copy.updated_at,
                    }),
                  });
                } catch (e) {
                  setCopying(null);
                  await flows.reload();
                  throw new Error(
                    `${t('تم إنشاء مسودة النسخة، لكن تعذر ربطها بالبوت. يمكنك تعديل قنواتها من المصمم.', 'A draft copy was created, but could not be assigned to the bot. Edit its channels in the builder.')} ${(e as Error).message}`,
                  );
                }
                setCopying(null);
                await flows.reload();
              });
            }}
          >
            <p>
              {t(
                'إنشاء نسخة مسودة في البوت المحدد دون تغيير التدفق الأصلي أو نشره.',
                'Create a draft copy in the selected bot without changing or publishing the original.',
              )}
            </p>
            {error && <p role="alert">{error}</p>}
            <label>
              {t('قائمة البوتات', 'Bot List')}
              <SearchInput aria-label={t('بحث في البوتات المحملة','Search loaded bots')} value={copySearch} onChange={e=>setCopySearch(e.target.value)} placeholder={t('بحث بالاسم أو المعرّف','Search name or ID')} />
              <select name="channelId" required value={copyTarget} onChange={e=>setCopyTarget(e.target.value)}>
                <option value="" disabled>
                  {t('اختر بوتًا', 'Select a bot')}
                </option>
                {channels.data
                  .filter((c) => c.id !== channelId && (c.id===copyTarget||`${c.name} ${c.external_id??''}`.toLocaleLowerCase().includes(copySearch.trim().toLocaleLowerCase())))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <div className={styles.dialogFooter}>
              <Button
                type="button"
                
                disabled={busy || !canManage}
                onClick={() => setCopying(null)}
              >
                {t('إغلاق', 'Close')}
              </Button>
              <Button variant="primary" disabled={busy || !canManage || !copyTarget || flowLimitReached}>
                {busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ', 'Save')}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
      <Dialog
        className={styles.managerDialog}
        open={creating}
        onClose={() => {
          if (!busy) setCreating(false);
        }}
        title={t('إنشاء تدفق', 'Create Flow')}
      >
        <form className={styles.form} onSubmit={create}>
          <p>
            {selected
              ? `${t('الحساب', 'Account')}: ${selected.name}`
              : t(
                  'سيكون التدفق متاحًا لكل الحسابات، ويمكن تخصيص قنواته من إعدادات المصمم قبل النشر.',
                  'The flow will be available to all accounts. You can restrict channels in builder settings before publishing.',
                )}
          </p>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          {quotaLabel && (
            <div className={styles.quotaBar} data-full={flowLimitReached} role="status">
              <span>
                <strong dir={language === 'ar' ? 'rtl' : 'ltr'}>{quotaLabel}</strong>
                {' · '}
                {t('أي مسودة جديدة تستهلك مكانًا من حد التدفقات.', 'Every new draft uses one flow slot.')}
              </span>
              {flowLimitReached && workspace.data.previewFlowQuotaAvailable && (
                <Button type="button" variant="primary" disabled={previewBusy}
                  onClick={() => void activatePreviewFlowQuota()}>
                  {previewBusy
                    ? t('جارٍ التفعيل…', 'Activating…')
                    : t('تفعيل تجربة 20 تدفقًا لمدة 7 أيام', 'Try 20 flows for 7 days')}
                </Button>
              )}
              {previewError && <span role="alert">{previewError}</span>}
              {flowLimitReached && (
                <Link href="/dashboard/subscription?tab=plans" className="btn">
                  {t('مقارنة الباقات', 'Compare plans')}
                </Link>
              )}
            </div>
          )}
          <label>
            {t('اسم التدفق', 'Flow name')}
            <input
              name="name"
              required
              maxLength={120}
              pattern=".*\S.*"
              autoFocus
              placeholder={t('مثال: القائمة الرئيسية', 'Example: Main menu')}
            />
          </label>
          <div className={styles.formActions}>
            <Button
              type="button"
              
              disabled={busy || !canManage}
              onClick={() => setCreating(false)}
            >
              {t('إلغاء', 'Cancel')}
            </Button>
            <Button variant="primary" disabled={busy || !selected || !canManage || flowLimitReached}>
              {busy ? t('جارٍ الإنشاء…', 'Creating…') : t('فتح المصمم', 'Open Builder')}
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog
        className={styles.managerDialog}
        open={!!moving}
        onClose={() => {
          if (!busy) setMoving(null);
        }}
        title={t('نقل إلى مجلد', 'Move to Folder')}
      >
        {moving && (
          <form
            key={moving.id}
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get('folder') ?? '').trim();
              void act(async () => {
                await api(`/flows/${moving.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    folderName: name || null,
                    expectedUpdatedAt: moving.updated_at,
                  }),
                });
                setMoving(null);
                await flows.reload();
              });
            }}
          >
            {error && <p role="alert">{error}</p>}
            <label>
              {t('اسم المجلد — فارغ للإزالة', 'Folder name — leave empty to remove')}
              <input
                name="folder"
                list="manager-folders"
                defaultValue={moving.folder_name ?? ''}
                maxLength={80}
              />
              <datalist id="manager-folders">
                {folders.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <Button variant="primary" disabled={busy || !canManage}>
              {t('حفظ', 'Save')}
            </Button>
          </form>
        )}
      </Dialog>
      <Dialog
        className={styles.managerDialog}
        open={!!deleting}
        onClose={() => {
          if (!busy) setDeleting(null);
        }}
        title={t('حذف التدفق', 'Delete Flow')}
      >
        {deleting && (
          <div className={styles.form}>
            <p>
              {t(
                'سيُحذف هذا التدفق نهائيًا. لا يمكن التراجع عن الحذف.',
                'This flow will be permanently deleted. This cannot be undone.',
              )}{' '}
              <strong>{deleting.name}</strong>
            </p>
            {error && <p role="alert">{error}</p>}
            <div className={styles.formActions}>
              <Button
                type="button"
                
                disabled={busy || !canManage}
                onClick={() => setDeleting(null)}
              >
                {t('إلغاء', 'Cancel')}
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={busy || !canManage}
                onClick={() =>
                  void act(async () => {
                    await api(`/flows/${deleting.id}`, { method: 'DELETE' });
                    setDeleting(null);
                    await flows.reload();
                  })
                }
              >
                {t('حذف', 'Delete')}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </main>
  );
}
