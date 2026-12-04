'use client';
import { statusTone } from '../product/status';
import { useTransientNotice } from '../product/useTransientNotice';
import { NavIcon } from '../product/NavIcon';
import { useEffect, useRef, useState } from 'react';
import { FieldInput, FieldSelect, Feedback, LoadingState, SearchInput, Button, Dialog } from '../product/ProductUI';
import { TemplateHistoryDialog } from './TemplateHistoryDialog';
import { TemplateReferencesDialog } from './TemplateReferencesDialog';
import { TemplateUsageDialog } from './TemplateUsageDialog';
import Link from 'next/link';
import styles from './whatsapp-templates.module.css';
import ChannelLogo from '../product/ChannelLogo';
import { api } from '../../lib/api';
import { useLocale } from '../product/locale';
import { download } from '../business/csv';
import { TemplateDraftForm, TemplateDraftSeed, TemplateRow } from '../business/TemplateDraftForm';
import { useData } from '../business/useData';
export default function Templates({
  params,
  embedded,
  onEditorDirtyChange,
}: {
  params: { id: string };
  embedded?: boolean;
  onEditorDirtyChange?: (dirty: boolean) => void;
}) {
  const { t, language } = useLocale();
  const path = `/channels/${params.id}/templates`;
  const data = useData<TemplateRow[]>(path, []);
  const availability = useData<{ state: string; mediaUpload?: boolean; lastAutomaticSyncAt?: string | null; lastManualSyncAt?: string | null; nextAutomaticSyncAt?: string | null; automaticSyncRetryAt?: string | null } | null>(
    path + '/availability',
    null,
  );
  const reloadAvailability = availability.reload;
  useEffect(() => {
    const refresh = () => { if (!document.hidden && !lock.current) void reloadAvailability(); };
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reloadAvailability]);
  const syncDate = (value?: string | null) => {
    if (!value) return t('لم تُسجل مزامنة بعد','Not recorded yet');
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return t('توقيت غير متاح','Timestamp unavailable');
    return date.toLocaleString(language === 'ar' ? 'ar-EG' : 'en-GB', {
      year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', timeZoneName:'short',
    });
  };
  const state = availability.data?.state;
  const metaBlocked = state !== 'ready';
  const [page, setPage] = useState(1);
  const [syncCount, setSyncCount] = useState<{
    synced?: number;
    unchanged?: number;
    skippedDrafts?: number;
    moreAvailable?: boolean;
    nextCursor?: string | null;
    lastManualSyncAt?: string | null;
  }>({});
  const [referenceTemplate, setReferenceTemplate] = useState<TemplateRow>();
  const [parameterTemplate, setParameterTemplate] = useState<TemplateRow>();
  const [usageTemplate, setUsageTemplate] = useState<TemplateRow>();
  const [historyTemplate, setHistoryTemplate] = useState<TemplateRow>();
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [organization, setOrganization] = useState<{
    row: TemplateRow; folder: string; tags: string; favorite: boolean;
  }>();
  const folders = [...new Set(data.data.flatMap(row => row.folder && row.status !== 'ARCHIVED' ? [row.folder] : []))]
    .sort((a, b) => a.localeCompare(b, language));

  const [filter, setFilter] = useState('all');
  const [order, setOrder] = useState('recent');
  const [categoryFilter,setCategoryFilter]=useState('all');
  const [languageFilter, setLanguageFilter] = useState('');
  const languages = [...new Set(data.data.map(row => row.language))];
  const languageNames = new Intl.DisplayNames([language], { type: 'language', fallback: 'none' });
  const languageLabel = (code: string) => {
    try { return languageNames.of(code.replaceAll('_', '-')) ?? code; }
    catch { return code; }
  };
  languages.sort((a, b) => languageLabel(a).localeCompare(languageLabel(b), language) || a.localeCompare(b));
  const [imported, setImported] = useState<TemplateDraftSeed>();
  const importInput = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<TemplateRow>();
  const [confirmation, setConfirmation] = useState<{
    row: TemplateRow;
    action: 'submit' | 'archive';
  }>();
  const lock = useRef(false);
  const dirty=useRef(false);
  const [editorUploading,setEditorUploading]=useState(false);
  const label = (value: string) =>
    (
      ({
        DRAFT: t('مسودة', 'Draft'),
        PENDING: t('قيد المراجعة', 'Pending review'),
        APPROVED: t('معتمد', 'Approved'),
        PAUSED: t('متوقف مؤقتًا', 'Paused'),
        DISABLED: t('معطّل', 'Disabled'),
        REJECTED: t('مرفوض', 'Rejected'),
        ARCHIVED: t('في سلة المسودات', 'In draft trash'),
        SUBMITTING: t('جارٍ التقديم', 'Submitting'),
        SUBMISSION_UNKNOWN: t('تحتاج مزامنة', 'Sync required'),
      }) as Record<string, string>
    )[value] || value;
  const visible = data.data.filter(
    (row) =>
      (filter === 'all' ? row.status !== 'ARCHIVED' : row.status === filter) && (categoryFilter==='all'||row.category===categoryFilter) &&
      (!folder || row.folder === folder) && (!favoritesOnly || row.favorite) &&
      (!languageFilter || row.language === languageFilter) &&
      [row.name, row.body, row.language, languageLabel(row.language), row.category, label(row.status), row.folder, ...(row.tags ?? []), ...row.examples]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  if (order === 'name') visible.sort((a, b) => a.name.localeCompare(b.name, language));
  const pages = Math.max(1, Math.ceil(visible.length / 12));
  const currentPage = Math.min(page, pages);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<TemplateRow | undefined>();
  const [saved, setSaved] = useState<'draft' | 'sync' | 'submit' | 'archive' | 'restore' | 'organization' | null>(
    null,
  );
  useTransientNotice(saved==='sync'&&(syncCount.skippedDrafts||syncCount.moreAvailable)?null:saved,()=>setSaved(null));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function act(
    url: string,
    body?: unknown,
    method = 'POST',
    action: 'draft' | 'sync' | 'submit' | 'archive' | 'restore' | 'organization' = 'draft',
    onSuccess?: (row: TemplateRow) => void,
  ) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    setSaved(null);
    try {
      const result = await api<
        TemplateRow & { synced?: number; unchanged?: number; skippedDrafts?: number; moreAvailable?: boolean; nextCursor?: string | null; lastManualSyncAt?: string | null }
      >(url, {
        method,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (action === 'sync') await Promise.all([data.reload(), reloadAvailability()]);
      else await data.reload();
      setSaved(action);
      if (action === 'sync') setSyncCount(result);
      onSuccess?.(result);
      return true;
    } catch (e) {
      if (action === 'sync') await Promise.all([data.reload(), reloadAvailability()]);
      else if (action === 'submit' || action === 'organization') await data.reload();
      const message = (e as Error).message;
      setError(
        message === 'A template already uses this name and language'
          ? t('فيه قالب بنفس الاسم واللغة. غيّر الاسم أو اللغة قبل الحفظ.', 'A template already uses this name and language. Change the name or language before saving.')
          : message === 'Template changed or is unavailable; reload before editing'
          ? t('تغيّر القالب. اقفل النافذة وافتحها تاني قبل الحفظ.', 'The template changed. Close and reopen this dialog before saving.')
          : message === 'External provider access is disabled by the environment operator'
          ? t(
              'ربط Meta متوقف في هذه البيئة. يمكنك حفظ المسودات محليًا.',
              'Meta access is disabled in this environment. You can still save drafts locally.',
            )
          : message ===
              'Submission outcome requires provider synchronization; automatic retry is disabled'
            ? t(
                'تعذّر تأكيد التقديم لدى Meta. زامن القوالب قبل إعادة المحاولة.',
                'Meta submission could not be confirmed. Sync templates before retrying.',
              )
            : message,
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function closeEditor() {
    dirty.current=false;
    onEditorDirtyChange?.(false);
    setCreating(false);
    setEditing(undefined);
    setCopy(undefined);
    setImported(undefined);
    setError('');
  }
  function cancelEditor(){if(busy||editorUploading)return;if(!dirty.current||confirm(t('إلغاء التعديلات غير المحفوظة؟','Discard unsaved changes?')))closeEditor();}
  function saveDraft(draft: unknown, review = false) {
    return act(
      editing ? path + '/' + editing.id : path,
      editing ? { revision: editing.revision, draft } : draft,
      editing ? 'PATCH' : 'POST',
      'draft',
      (row) => {
        closeEditor();
        if (review) setConfirmation({ row, action: 'submit' });
      },
    );
  }
  async function importDraft(file: File) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setSaved(null);
    try {
      if (file.size > 64 * 1024) throw new Error('File too large');
      const document: unknown = JSON.parse(await file.text());
      const draft = await api<TemplateDraftSeed>(path + '/portable/preview', {
        method: 'POST', body: JSON.stringify(document),
      });
      setImported(draft);
    } catch {
      setError(t('تعذّر الاستيراد. اختر ملف مسودة واتساب من Bot Two بحجم لا يزيد عن ٦٤ كيلوبايت.',
        'Import failed. Choose a Bot Two WhatsApp draft JSON file up to 64 KB.'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function exportDraft(row: TemplateRow) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const file = await api<unknown>(path + '/' + row.id + '/portable');
      download('bot-two-whatsapp-draft.json', JSON.stringify(file, null, 2), 'application/json;charset=utf-8');
    } catch {
      setError(t('تعذّر تصدير المسودة. حدّث القائمة وحاول مرة تانية.', 'Could not export the draft. Refresh the list and try again.'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (creating || editing || copy || imported) {
    return (
      <section className={styles.editor}>
        <button type="button" className={styles.back} disabled={busy||editorUploading} onClick={cancelEditor}>
          <NavIcon name="chevron"/>{t('العودة إلى القوالب', 'Back to templates')}
        </button>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <TemplateDraftForm
          key={editing ? editing.id + ':' + editing.revision : copy ? 'copy:' + copy.id : 'new'}
          initial={editing || copy || imported}
          busy={busy}
          cancel={cancelEditor}
          onDirtyChange={value=>{dirty.current=value;onEditorDirtyChange?.(value);}}
          onUploadChange={setEditorUploading}
          uploadMedia={
            availability.data?.mediaUpload
              ? async (file, format) => {
                  const form = new FormData();
                  form.set('file', file);
                  const result = await api<{ h: string }>(
                    path + '/media?format=' + encodeURIComponent(format),
                    { method: 'POST', body: form },
                  );
                  return result.h;
                }
              : undefined
          }
          save={saveDraft}
          saveAndReview={metaBlocked ? undefined : (draft) => saveDraft(draft, true)}
        />
      </section>
    );
  }
  return (
    <section className={styles.page} data-embedded={embedded ? "true" : undefined}>
      {!embedded && (
        <Link className={styles.back} href={'/dashboard/channels?manage=' + params.id}>
          <NavIcon name="chevron"/>{t('العودة إلى قنوات الاتصال', 'Back to channels')}
        </Link>
      )}
      <header className={styles.heading}>
        <div className={styles.title}>
          <span aria-hidden="true">
            <ChannelLogo id="whatsapp" />
          </span>
          <div>
            <h1>{t('قوالب واتساب', 'WhatsApp templates')}</h1>
            <p>
              {t(
                'جهّز رسائل متكررة مثل تأكيد الحجز. راجع حالة موافقة Meta قبل استخدام القالب.',
                'Prepare messages such as booking confirmations. Check Meta approval before using a template.',
              )}
            </p>
          </div>
        </div>
        <div className={styles.actions}>
          <Button
            variant="primary"
            disabled={busy || creating || !!editing}
            onClick={() => {
              setError('');
              setSaved(null);
              setCreating(true);
            }}
          >
            <NavIcon name="plus"/>{t('قالب جديد', 'New template')}
          </Button>
          <input type="file" ref={importInput} hidden accept=".json,application/json" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importDraft(file);
          }} />
          <Button type="button"  disabled={busy} onClick={() => importInput.current?.click()}>
            {t('استيراد مسودة', 'Import draft')}
          </Button>
          <Button
            
            busy={busy} disabled={busy || metaBlocked}
            onClick={() => void act(path + '/sync', undefined, 'POST', 'sync')}
          >
            <NavIcon name="refresh"/>{t('مزامنة من Meta', 'Sync from Meta')}
          </Button>
        </div>
      </header>
      {state === 'environment_disabled' && (
        <div className={styles.info} role="status">
          <strong>{t('اتصال Meta غير متاح هنا', 'Meta connection unavailable here')}</strong>
          <p>
            {t(
              'مزامنة القوالب وإرسالها للمراجعة متوقّفان في هذه البيئة. يمكنك إنشاء المسودات وتعديلها.',
              'Sync and submission are disabled in this environment. You can create and edit drafts.',
            )}
          </p>
        </div>
      )}
      {state === 'account_required' && (
        <div className={styles.info} role="status">
          {t(
            'اربط القناة بحساب واتساب للأعمال لتتمكن من المزامنة والتقديم للمراجعة.',
            'Connect this channel to a WhatsApp Business account to sync and submit templates.',
          )}
          <Link className="btn" href="/dashboard/channels/connect/whatsapp">
            {t('إدارة اتصال واتساب', 'Manage WhatsApp connection')}
          </Link>
        </div>
      )}
      {state === 'ready' && <div className={styles.syncStatus} aria-live="polite">
        <span><NavIcon name="refresh"/>{t('آخر مزامنة تلقائية ناجحة','Last successful automatic sync')}: <bdi>{syncDate(availability.data?.lastAutomaticSyncAt)}</bdi></span>
        <span><NavIcon name="stopwatch"/>{t('آخر مزامنة يدوية ناجحة','Last successful manual sync')}: <bdi>{syncDate(availability.data?.lastManualSyncAt ?? syncCount.lastManualSyncAt)}</bdi></span>
        {availability.data?.nextAutomaticSyncAt && !availability.data.automaticSyncRetryAt && <span>{t('المزامنة التلقائية القادمة (موعد متوقع)','Next automatic sync (scheduled)')}: <bdi>{syncDate(availability.data.nextAutomaticSyncAt)}</bdi></span>}
        {busy && <span role="status">{t('جارٍ تنفيذ الإجراء…','Working…')}</span>}
        {syncCount.moreAvailable && <span>{t('المزامنة اليدوية لم تكتمل؛ تابع المزامنة.','Manual sync is incomplete; continue syncing.')}</span>}
      </div>}
      {availability.data?.automaticSyncRetryAt && (
        <p className="notice" role="status">
          {t('تعذّرت آخر مزامنة تلقائية. المحاولة التالية بعد', 'Automatic sync failed. Next attempt after')}{' '}
          <time dateTime={availability.data.automaticSyncRetryAt}>
            {syncDate(availability.data.automaticSyncRetryAt)}
          </time>
        </p>
      )}
      {availability.error && (
        <div className={styles.info}>
          {t('تعذّر التحقق من اتصال Meta.', 'Could not check the Meta connection.')}
          <Button type="button"  onClick={() => void availability.reload()}>
            {t('إعادة المحاولة', 'Retry')}
          </Button>
        </div>
      )}
      {saved && (
        <p className="notice" role="status">
          {saved === 'sync'
            ? t(
                `تمت إضافة أو تحديث ${syncCount.synced ?? 0} قالب. قوالب مطابقة بالفعل: ${syncCount.unchanged ?? 0}.`,
                `Added or updated ${syncCount.synced ?? 0} templates. Already up to date: ${syncCount.unchanged ?? 0}.`,
              )
            : saved === 'submit'
              ? t('تم تقديم القالب للمراجعة.', 'Template submitted for review.')
              : saved === 'archive'
                ? t('نُقلت المسودة إلى السلة.', 'Draft moved to trash.')
                : saved === 'organization'
                  ? t('تم حفظ تنظيم القالب.', 'Template organization saved.')
                  : saved === 'restore'
                  ? t('تمت استعادة المسودة.', 'Draft restored.')
                  : t('تم حفظ المسودة.', 'Draft saved.')}
        </p>
      )}
      {saved === 'sync' && !!syncCount.skippedDrafts && (
        <p role="status">
          {t(
            'تُركت المسودات المحلية اللي لها نفس أسماء قوالب Meta من غير تعديل.',
            'Local drafts matching Meta template names were preserved.',
          )}
        </p>
      )}
      {syncCount.nextCursor && (
        <div className={styles.info}>
          <span role="status">{t('توجد قوالب أخرى على Meta.', 'More templates are available from Meta.')}</span>
          <Button type="button"  disabled={busy || metaBlocked}
            onClick={() => void act(path + '/sync?' + new URLSearchParams({ cursor: syncCount.nextCursor! }), undefined, 'POST', 'sync')}>
            {t('متابعة المزامنة', 'Continue sync')}
          </Button>
        </div>
      )}
      {data.loading && <LoadingState>{t('جارٍ تحميل القوالب…', 'Loading templates…')}</LoadingState>}
      {(error || data.error) && (
        <p className="notice error" role="alert">
          {error || data.error}
        </p>
      )}
      <div className={styles.metrics}>{([['all','grid',t('كل القوالب','All templates')],['APPROVED','circleCheck',t('معتمدة','Approved')],['DRAFT','edit',t('مسودات','Drafts')],['PENDING','stopwatch',t('قيد المراجعة','Pending')],['REJECTED','circleClose',t('مرفوضة','Rejected')],['ARCHIVED','trash',t('السلة','Trash')]] as const).map(([key,icon,label])=><button type="button" key={key} data-status={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);setPage(1)}}><NavIcon name={icon}/><span><small>{label}</small><strong>{data.loading||data.error?'—':data.data.filter(row=>key==='all'?row.status!=='ARCHIVED':row.status===key).length}</strong></span></button>)}</div>
      <div className={styles.filters}>
        <label className="field">
          {t('بحث القوالب', 'Search templates')}
          <SearchInput placeholder={t('الاسم أو محتوى الرسالة…','Name or message content…')}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="field">
          {t('الحالة', 'Status')}
          <FieldSelect
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="all">{t('كل القوالب', 'All templates')}</option>
            {[
              'DRAFT',
              'PENDING',
              'APPROVED',
              'REJECTED',
              'PAUSED',
              'DISABLED',
              'SUBMITTING',
              'SUBMISSION_UNKNOWN',
              'ARCHIVED',
            ].map((value) => (
              <option value={value} key={value}>
                {label(value)}
              </option>
            ))}
          </FieldSelect>
        </label>
        <label className="field">{t('المجلد', 'Folder')}
          <FieldSelect value={folder} onChange={e => { setFolder(e.target.value); setPage(1); }}>
            <option value="">{t('كل المجلدات', 'All folders')}</option>
            {folder && !folders.includes(folder) && <option value={folder}>{folder}</option>}
            {folders.map(name => <option key={name}>{name}</option>)}
          </FieldSelect>
        </label>
        <Button type="button"  aria-pressed={favoritesOnly}
          onClick={() => { setFavoritesOnly(!favoritesOnly); setPage(1); }}>
          {t('المفضلة فقط', 'Favorites only')}
        </Button>
        <label className="field">{t('التصنيف','Category')}<FieldSelect value={categoryFilter} onChange={e=>{setCategoryFilter(e.target.value);setPage(1)}}><option value="all">{t('كل التصنيفات','All categories')}</option><option value="UTILITY">{t('خدمي','Utility')}</option><option value="MARKETING">{t('تسويقي','Marketing')}</option><option value="AUTHENTICATION">{t('مصادقة','Authentication')}</option></FieldSelect></label>
        <label className="field">
          {t('اللغة', 'Language')}
          <FieldSelect value={languageFilter} onChange={event => { setLanguageFilter(event.target.value); setPage(1); }}>
            <option value="">{t('كل اللغات', 'All languages')}</option>
            {languageFilter && !languages.includes(languageFilter) && (
              <option value={languageFilter}>{languageLabel(languageFilter)}</option>
            )}
            {languages.map(code => <option key={code} value={code}>{languageLabel(code)} · {code}</option>)}
          </FieldSelect>
        </label>
        <label className="field">
          {t('الترتيب', 'Sort')}
          <FieldSelect
            value={order}
            onChange={(event) => {
              setOrder(event.target.value);
              setPage(1);
            }}
          >
            <option value="recent">{t('الأحدث أولًا', 'Newest first')}</option>
            <option value="name">{t('حسب الاسم', 'By name')}</option>
          </FieldSelect>
        </label>
        <Button type="button" icon="filter" disabled={!search&&!folder&&!favoritesOnly&&filter==='all'&&categoryFilter==='all'&&!languageFilter&&order==='recent'} onClick={()=>{setSearch('');setFolder('');setFavoritesOnly(false);setFilter('all');setCategoryFilter('all');setLanguageFilter('');setOrder('recent');setPage(1);}}>{t('مسح الفلاتر','Clear filters')}</Button>
      </div>
      <div className={styles.list}>
        {visible.slice((currentPage - 1) * 12, currentPage * 12).map((x) => (
          <section className={styles.template} key={x.id}>
            <div className={styles.cardHeading}><h2><bdi>{x.name}</bdi></h2><span className="product-status" data-tone={statusTone(x.status)}><NavIcon name={x.status==='APPROVED'?'circleCheck':x.status==='REJECTED'?'circleClose':x.status==='DRAFT'?'edit':'stopwatch'}/>{label(x.status)}</span></div>
            {x.error && x.status !== 'REJECTED' && (
              <p className="notice" role="status">
                {t(
                  'تحتاج نتيجة التقديم إلى المزامنة قبل أي محاولة أخرى.',
                  'Synchronize the submission outcome before any further attempt.',
                )}
              </p>
            )}
            {x.status === 'REJECTED' && x.error && <p role="status">{x.error}</p>}
            {x.quality_score && (
              <p className={styles.metadata}>
                {t('جودة Meta', 'Meta quality')} · {{
                  GREEN: t('مرتفعة', 'High'),
                  YELLOW: t('متوسطة', 'Medium'),
                  RED: t('منخفضة', 'Low'),
                  UNKNOWN: t('في انتظار التقييم', 'Pending rating'),
                }[x.quality_score]}
              </p>
            )}
            {!x.supported && (
              <p className="notice">
                {t(
                  'نوع القالب يحتاج دعم مكونات إضافية قبل إرساله.',
                  'This variant needs additional component support before it can be sent.',
                )}
              </p>
            )}
             <p className={styles.metadata}>
              {languageLabel(x.language)} ·{' '}
              {x.category === 'UTILITY'
                ? t('خدمي', 'Utility')
                : x.category === 'MARKETING'
                  ? t('تسويقي', 'Marketing')
                  : x.category === 'AUTHENTICATION' ? t('مصادقة', 'Authentication') : x.category}
            </p>
            {x.components
              .filter((c) => c.type === 'HEADER')
              .map((c, i) => (
                <p key={i} className="font-semibold">
                  {c.format === 'TEXT'
                    ? c.text
                    : `${t('ترويسة وسائط', 'Media header')} · ${c.format}`}
                </p>
              ))}
            <p dir="auto" className={styles.message}>{x.body.replace(/\{\{(\d+)\}\}/g,(token,index)=>x.examples[Number(index)-1]||token)}</p>
            {x.components
              .filter((c) => c.type === 'FOOTER')
              .map((c, i) => (
                <p key={i} className="muted">
                  {c.text}
                </p>
              ))}
            <div className="flex flex-wrap gap-2">
              {x.components
                .find((c) => c.type === 'BUTTONS')
                ?.buttons?.map((b, i) => (
                  <span key={i} className="badge">
                    {b.text}
                  </span>
                ))}
            </div>
            {x.examples.length > 0 && (
              <details>
                <summary>{t('أمثلة المتغيرات', 'Variable examples')}</summary>
                <ol>
                  {x.examples.map((example, index) => (
                    <li key={index}>
                      <bdi>{example}</bdi>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {(x.favorite || x.folder || !!x.tags?.length) && (
              <div className="flex flex-wrap gap-2">
                {x.favorite && <span className="badge">{t('مفضلة', 'Favorite')}</span>}
                {x.folder && <span className="badge" dir="auto">{x.folder}</span>}
                {x.tags?.map(tag => <span className="badge" dir="auto" key={tag}>{tag}</span>)}
              </div>
            )}
            <div className={styles.cardActions}>
              {x.status !== 'ARCHIVED' && x.category !== 'AUTHENTICATION' && /\{\{\d+\}\}/.test(x.body) && <Button type="button"  onClick={()=>setParameterTemplate(x)}>{t('إعداد المتغيرات','Variable settings')}</Button>}
              <details className="product-action-menu" data-action-menu>
                <summary className="btn"><NavIcon name="moreVertical"/>{t('المزيد','More actions')}</summary>
                <div className="product-action-menu-items">
              <Button type="button"  onClick={() => setReferenceTemplate(x)}>
                {t('أماكن الاستخدام', 'Where used')}
              </Button>

              <Button type="button"  onClick={() => setUsageTemplate(x)}>
                {t('سجل الاستخدام', 'Usage history')}
              </Button>

              <Button type="button"  onClick={() => setHistoryTemplate(x)}>
                {t('سجل الإصدارات', 'Version history')}
              </Button>

              {x.status !== 'ARCHIVED' && x.organization_revision !== undefined && (
                <Button type="button"  disabled={busy} onClick={() => {
                  setError('');
                  setOrganization({ row: x, folder: x.folder ?? '', tags: x.tags?.join('، ') ?? '', favorite: !!x.favorite });
                }}>
                  <NavIcon name="folder" />{t('تنظيم القالب', 'Organize template')}
                </Button>
              )}
              {x.supported &&
              x.status !== 'ARCHIVED' &&
              ['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(x.category) && (
                <Button
                  type="button"
                  
                  disabled={busy}
                  onClick={() => {
                    setSaved(null);
                    setError('');
                    setCopy({
                      ...x,
                      name: x.name.slice(0, 507) + '_copy',
                      examples: x.examples.length
                        ? x.examples
                        : x.components.find((c) => c.type === 'BODY')?.example?.body_text?.[0] ||
                          [],
                    });
                  }}
                >
                  <NavIcon name="copy"/>{t('نسخ إلى مسودة', 'Copy to draft')}
                </Button>
              )}
              {x.status === 'DRAFT' && !x.components.some(c =>
                (c.type === 'HEADER' && c.format !== 'TEXT') ||
                (c.type === 'CAROUSEL' && c.cards?.[0]?.components.some(item =>
                  item.type === 'HEADER' && item.format !== 'PRODUCT'))
              ) && (
                <Button type="button"  disabled={busy} onClick={() => void exportDraft(x)}>
                  <NavIcon name="download"/>{t('تصدير المسودة', 'Export draft')}
                </Button>
              )}
            {x.status === 'DRAFT' && (
              <Button
                type="button"
                
                variant="danger" disabled={busy}
                onClick={() => {
                  setError('');
                  setConfirmation({ row: x, action: 'archive' });
                }}
              >
                <NavIcon name="trash"/>{t('نقل إلى السلة', 'Move to trash')}
              </Button>
            )}
                </div>
              </details>
            {x.status === 'ARCHIVED' && (
              <Button
                type="button"
                
                disabled={busy}
                onClick={() =>
                  void act(
                    path + '/' + x.id + '/restore',
                    { revision: x.revision },
                    'POST',
                    'restore',
                  )
                }
              >
                <NavIcon name="undo"/>{t('استعادة المسودة', 'Restore draft')}
              </Button>
            )}
            {x.status === 'DRAFT' && (
              <Button
                
                disabled={busy}
                onClick={() => {
                  setCreating(false);
                  setError('');
                  setSaved(null);
                  setEditing(x);
                }}
              >
                <NavIcon name="edit"/>{t('تعديل المسودة', 'Edit draft')}
              </Button>
            )}
            {x.status === 'DRAFT' && (
              <Button
                
                disabled={busy || metaBlocked}
                onClick={() => {
                  setError('');
                  setConfirmation({ row: x, action: 'submit' });
                }}
              >
                <NavIcon name="delivery"/>{t('تقديم للموافقة لدى Meta', 'Submit for Meta approval')}
              </Button>
            )}
            </div></section>
        ))}
      </div>
      {!data.loading && !data.error && !visible.length && !creating && (
        <div className={styles.empty}>
          <h2>{t('لا توجد قوالب مطابقة', 'No matching templates')}</h2>
        </div>
      )}
      {pages > 1 && (
        <nav className={styles.actions} aria-label={t('صفحات القوالب', 'Template pages')}>
          <Button
            
            disabled={currentPage === 1}
            onClick={() => setPage(currentPage - 1)}
          >
            {t('السابق', 'Previous')}
          </Button>
          <span>
            {currentPage} / {pages}
          </span>
          <Button
            
            disabled={currentPage === pages}
            onClick={() => setPage(currentPage + 1)}
          >
            {t('التالي', 'Next')}
          </Button>
        </nav>
      )}
      {parameterTemplate && <SharedParameterDialog key={parameterTemplate.id} template={parameterTemplate} path={path+'/'+parameterTemplate.id+'/parameter-settings'} close={()=>setParameterTemplate(undefined)}/>}
      {referenceTemplate && <TemplateReferencesDialog
        name={referenceTemplate.name}
        path={path + '/' + referenceTemplate.id + '/references'}
        onClose={() => setReferenceTemplate(undefined)}
      />}
      {usageTemplate && <TemplateUsageDialog
        name={usageTemplate.name}
        path={path + '/' + usageTemplate.id + '/usage'}
        onClose={() => setUsageTemplate(undefined)}
      />}
      {historyTemplate && <TemplateHistoryDialog
        key={historyTemplate.id}
        template={{
          name: historyTemplate.name,
          path: path + '/' + historyTemplate.id + '/history',
          language: historyTemplate.language,
          revision: historyTemplate.status === 'DRAFT' ? historyTemplate.revision : undefined,
        }}
        onClose={() => setHistoryTemplate(undefined)}
        onRestored={revision => {
          setHistoryTemplate(row => row ? { ...row, revision } : row);
          void data.reload();
        }}
      />}
      <Dialog open={!!organization} title={t('تنظيم القالب', 'Organize template')}
        onClose={() => { if (!lock.current) { setOrganization(undefined); setError(''); } }}>
        {organization && <form className="stack" onSubmit={async e => {
          e.preventDefault();
          const tags = organization.tags.split(/[,،]/).map(tag => tag.trim()).filter(Boolean);
          if (tags.length > 10 || tags.some(tag => tag.length > 40)) {
            setError(t('أدخل حتى ١٠ وسوم، بحد أقصى ٤٠ حرفًا لكل وسم.', 'Use up to 10 tags, with 40 characters per tag.'));
            return;
          }
          await act(path + '/' + organization.row.id + '/organization', {
            revision: organization.row.organization_revision,
            folder: organization.folder,
            tags,
            favorite: organization.favorite,
          }, 'PATCH', 'organization', () => setOrganization(undefined));
        }}>
          <bdi>{organization.row.name}</bdi>
          {error && <Feedback error>{error}</Feedback>}
          <label className="field">{t('المجلد', 'Folder')}
            <FieldInput dir="auto" maxLength={60} value={organization.folder}
              onChange={e => setOrganization({ ...organization, folder: e.target.value })} />
          </label>
          <label className="field">{t('الوسوم مفصولة بفواصل', 'Comma-separated tags')}
            <FieldInput dir="auto" maxLength={430} value={organization.tags}
              onChange={e => setOrganization({ ...organization, tags: e.target.value })} />
          </label>
          <label><input type="checkbox" checked={organization.favorite}
            onChange={e => setOrganization({ ...organization, favorite: e.target.checked })} />
            {' '}{t('إضافة إلى المفضلة', 'Add to favorites')}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy}>{t('حفظ', 'Save')}</Button>
          </div>
        </form>}
      </Dialog>
      <Dialog
        open={!!confirmation}
        onClose={() => {
          if (!busy) setConfirmation(undefined);
        }}
        title={
          confirmation?.action === 'submit'
            ? t('تأكيد تقديم القالب إلى Meta', 'Confirm submission to Meta')
            : t('نقل المسودة إلى السلة', 'Move draft to trash')
        }
      >
        {confirmation && (
          <>
            <p>
              <bdi>{confirmation.row.name}</bdi>
            </p>
            <p>
              {confirmation.action === 'submit'
                ? t(
                    'سيُرسل محتوى القالب إلى Meta للمراجعة. الإجراء لا يرسل رسالة إلى العملاء.',
                    'The template content will be sent to Meta for review. This does not send a message to customers.',
                  )
                : t(
                    'تقدر تستعيد المسودة من فلتر «في سلة المسودات».',
                    'Restore the draft from the draft trash filter.',
                  )}
            </p>
            {error && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <Button
                type="button"
                
                disabled={busy}
                onClick={() => setConfirmation(undefined)}
              >
                {t('إلغاء', 'Cancel')}
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={busy}
                onClick={() => {
                  const { action, row } = confirmation;
                  void act(
                    path + '/' + row.id + '/' + action,
                    action === 'archive' ? { revision: row.revision } : undefined,
                    'POST',
                    action,
                    () => setConfirmation(undefined),
                  );
                }}
              >
                {confirmation.action === 'submit'
                  ? t('تأكيد التقديم', 'Confirm submission')
                  : t('تأكيد النقل', 'Confirm move')}
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </section>
  );
}

type SharedParameter = {label:string;source:string};

function SharedParameterDialog({template,path,close}:{template:TemplateRow;path:string;close:()=>void}) {
  const {t}=useLocale();
  const config=useData<{parameters:SharedParameter[]}>(path,{parameters:[]});
  const custom=useData<{key:string;label:string}[]>('/crm/fields',[]);
  const [busy,setBusy]=useState(false);
  return <Dialog open title={t('إعداد متغيرات القالب','Template variable settings')} onClose={()=>{if(!busy)close();}}>
    <div className="stack">
      <bdi>{template.name}</bdi>
      {config.loading && <LoadingState>{t('جارٍ التحميل…','Loading…')}</LoadingState>}
      {config.error && <p role="alert">{config.error} <Button type="button"  onClick={()=>void config.reload()}>{t('إعادة المحاولة','Retry')}</Button></p>}
      {!config.loading&&!config.error&&config.loadedPath===path&&<SharedParameterForm template={template} path={path} initial={config.data.parameters??[]} customFields={custom.data} fieldsError={custom.error} fieldsLoading={custom.loading} busy={busy} setBusy={setBusy} close={close}/>}
    </div>
  </Dialog>;
}

function SharedParameterForm({template,path,initial,customFields,fieldsError,fieldsLoading,busy,setBusy,close}:{template:TemplateRow;path:string;initial:SharedParameter[];customFields:{key:string;label:string}[];fieldsError:string;fieldsLoading:boolean;busy:boolean;setBusy:(value:boolean)=>void;close:()=>void}) {
  const {t}=useLocale();
  const tokens=[...new Set(template.body.match(/\{\{\d+\}\}/g)??[])].sort((a,b)=>Number(a.slice(2,-2))-Number(b.slice(2,-2)));
  const [parameters,setParameters]=useState<SharedParameter[]>(()=>tokens.map((_,i)=>initial[i]??{label:'',source:''}));
  const [error,setError]=useState('');
  const lock=useRef(false);
  const sources=[
    ['',t('إدخال يدوي عند الإرسال','Manual entry at send time')],
    ['{{contact.name}}',t('اسم العميل','Contact name')],
    ['{{company.name}}',t('اسم الشركة','Company name')],
    ['{{channel.name}}',t('اسم القناة','Channel name')],
    ['{{order.id}}',t('رقم الطلب','Order ID')],
    ['{{order.status}}',t('حالة الطلب','Order status')],
    ['{{order.total}}',t('إجمالي الطلب','Order total')],
    ['{{order.currency}}',t('عملة الطلب','Order currency')],
    ['{{booking.id}}',t('رقم الحجز القادم','Upcoming booking ID')],
    ['{{booking.date}}',t('تاريخ الحجز القادم','Upcoming booking date')],
    ['{{booking.time}}',t('ساعة الحجز القادم','Upcoming booking time')],
    ['{{booking.service}}',t('اسم الخدمة','Booked service')],
    ['{{booking.timezone}}',t('المنطقة الزمنية للحجز','Booking timezone')],
    ...customFields.filter(f=>/^[a-z][a-z0-9_]{0,99}$/.test(f.key)).map(f=>['{{contact.field:'+f.key+'}}',f.label]),
  ];
  const update=(index:number,patch:Partial<SharedParameter>)=>setParameters(prev=>prev.map((p,i)=>i===index?{...p,...patch}:p));
  return <form className="stack" onSubmit={async e=>{
    e.preventDefault();
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try {await api(path,{method:'PATCH',body:JSON.stringify({body:template.body,parameters})});close();}
    catch(e){setError((e as Error).message);}
    finally{lock.current=false;setBusy(false);}
  }}>
    <p>{t('اضبط الأسماء والمصادر مرة واحدة لكل موظفي الشركة. إذا لم تتوفر قيمة للعميل، سيطلبها محرر الإرسال يدويًا. لا يتم حفظ قيم العملاء هنا أو تغيير محتوى القالب المعتمد.','Set labels and sources once for all company staff. Missing recipient data is entered manually at send time. This does not store customer values or modify approved template content.')}</p>
    <p className="notice whitespace-pre-wrap" dir="auto">{template.body}</p>
    {fieldsLoading&&<small>{t('جارٍ تحميل الحقول المخصصة…','Loading custom fields…')}</small>}
    {fieldsError&&<LoadingState>{t('تعذر تحميل بعض الحقول المخصصة.','Some custom fields could not be loaded.')}</LoadingState>}
    {tokens.map((token,index)=><div key={token} className="stack card">
      <label className="field">{t('اسم المتغير','Variable label')} <bdi>{token}</bdi>
        <FieldInput maxLength={80} dir="auto" disabled={busy} value={parameters[index].label} placeholder={t('مثال: تاريخ الموعد','Example: appointment date')} onChange={e=>update(index,{label:e.target.value})}/>
      </label>
      <label className="field">{t('مصدر القيمة','Value source')}
        <FieldSelect disabled={busy} value={parameters[index].source} onChange={e=>update(index,{source:e.target.value})}>
          {sources.map(([key,label])=><option key={key} value={key}>{label}</option>)}
          {!sources.some(([key])=>key===parameters[index].source)&&<option value={parameters[index].source}>{t('مصدر محفوظ','Saved source')} · {parameters[index].source}</option>}
        </FieldSelect>
      </label>
    </div>)}
    {error&&<p role="alert">{error}</p>}
    <Button type="submit" variant="primary" disabled={busy||tokens.length>20}>{busy?t('جارٍ الحفظ…','Saving…'):t('حفظ إعدادات الشركة','Save company settings')}</Button>
  </form>;
}
