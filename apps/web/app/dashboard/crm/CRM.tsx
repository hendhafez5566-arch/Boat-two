'use client';
import { PipelineStages } from '../../../components/business/PipelineStages';
import product from '../../../components/business/crm-product.module.css';
import design from '../../../components/business/crm-design.module.css';
import { DisclosureSummary } from '../../../components/product/DisclosureSummary';

import type { ContactField } from '../../../lib/inbox-contact-fields';
import { ContactEditor } from '../../../components/business/ContactEditor';
import { CrmScoring } from '../../../components/business/CrmScoring';
import { CrmAutomation } from '../../../components/business/CrmAutomation';
import { CrmSegments } from '../../../components/business/CrmSegments';
import { CrmImport } from '../../../components/business/CrmImport';
import { NavIcon } from '../../../components/product/NavIcon';
import SubscriberProfile from '../../../components/business/SubscriberProfile';
import styles from '../../../components/business/subscribers.module.css';
import { useChannelContext } from '../../../components/product/useChannelContext';
import { FieldInput, FieldSelect, ConfirmDialog, SearchInput, Button, Dialog } from '../../../components/product/ProductUI';
import { statusLabel } from '../../../components/product/status';
import { CrmJobs } from '../../../components/business/CrmJobs';
import { ContactLifecycle } from '../../../components/business/ContactLifecycle';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../lib/api';
import { useLocale } from '../../../components/product/locale';
import { useCrmEditBody } from '../../../components/business/useCrmEditBody';
import { useCrmDraftGuard } from '../../../components/business/useCrmDraftGuard';
import { useData } from '../../../components/business/useData';
import { download, exportCsv } from '../../../components/business/csv';
type Contact = {
  lists?: { id: string; name: string }[];
  sequences?: { id: string; name: string; status: string }[];
  consents?: { channelId: string; status: string }[];
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  lifecycle: string;
  tags: string[];
  owner_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  attributes: Record<string, string | number | boolean | null>;
};
type Pipeline = {
  id: string;
  name: string;
  stages: string[];
  owner_id: string | null;
  ownership_revision: number;
};
const lifecycleIcons: Record<string, string> = {
  lead: 'user', qualified: 'flag', customer: 'circleCheck', inactive: 'userClock',
};
const COLUMNS = ['contact', 'lifecycle', 'tags', 'id'] as const;
type Column = (typeof COLUMNS)[number];

export default function CRM({ initialTab = 'contacts' }: { initialTab?: string }) {
  const { t } = useLocale();
  const workspace = useData<{ role: string }>('/workspace', { role: '' });
  const canManage = ['owner', 'admin'].includes(workspace.data.role);
  const [tab, setTab] = useState(initialTab);
  const [configTab,setConfigTab]=useState('fields');
  const [fieldOpen,setFieldOpen]=useState(false);
  const overview = useData<{contacts:{total:number;qualified:number;unassigned:number;unattended:number}}|null>(tab==='contacts'?'/crm/workspace/analytics':null,null);
  const [headMenu, setHeadMenu] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportFields, setExportFields] = useState(['name', 'email', 'phone', 'lifecycle', 'tags']);
  const exportPending = useRef(false);
  const [importOpen, setImportOpen] = useState(false);
  useEffect(() => {
    if (!headMenu) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest('[data-subscriber-menu]')) setHeadMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHeadMenu(null);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [headMenu]);
  const [cols, setCols] = useState<Column[]>(['contact', 'lifecycle']);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('crm.columns') || 'null');
      if (Array.isArray(saved)) setCols(saved.filter((c): c is Column => COLUMNS.includes(c)));
    } catch {
      /* Optional column preferences. */
    }
  }, []);
  const toggleCol = (c: Column, on: boolean) =>
    setCols((cur) => {
      const next = on ? [...cur, c] : cur.filter((x) => x !== c);
      try {
        localStorage.setItem('crm.columns', JSON.stringify(next));
      } catch {
        /* Optional column preferences. */
      }
      return next;
    });
  const [q, setQ] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  function applySearch(value: string) {
    setQ(value);
    setSearchDraft(value);
    setPage(1);
  }
  useEffect(() => {
    if (searchDraft === q) return;
    const timer = setTimeout(() => {
      setQ(searchDraft);
      setPage(1);
    }, 180);
    return () => clearTimeout(timer);
  }, [searchDraft, q]);
  const [channelId, setChannelId] = useChannelContext();
  const [listId, setListId] = useState(''),
    [sequenceId, setSequenceId] = useState(''),
    [sequenceStatus, setSequenceStatus] = useState(''),
    [consentStatus, setConsentStatus] = useState('');
  const filterChannels = useData<{ id: string; name: string; type: string }[]>('/channels', []);
  const filterLists = useData<{ id: string; name: string }[]>(
    canManage ? '/contact-lists' : null,
    [],
  );
  const filterSequences = useData<{ id: string; name: string }[]>(
    canManage ? '/sequences' : null,
    [],
  );
  const bulkPending = useRef(false);
  const [bulkConfirmation,setBulkConfirmation]=useState<{scope:string;names:string[];path:string;ids:string[];run:()=>Promise<void>}|null>(null);
  const [selectedBulkIds, setBulkIds] = useState<string[]>([]);
  const [stage, setStage] = useState('');
  const [quickFilter, setQuickFilter] = useState('');
  function chooseQuickFilter(value: string) {
    setQuickFilter(value);
    setStage('');
    setPage(1);
    setRouteFilters((previous) => {
      const next = { ...previous };
      for (const key of ['lifecycle', 'unassigned', 'withoutFollowup', 'hasOpenDeal'])
        delete next[key];
      if (value === 'lead' || value === 'qualified') next.lifecycle = value;
      if (value === 'unassigned') next.unassigned = 'true';
      if (value === 'withoutFollowup') next.withoutFollowup = 'true';
      return next;
    });
  }
  const [tag, setTag] = useState('');
  const [archiveFilter, setArchiveFilter] = useState('active');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(''), 4000);
    return () => window.clearTimeout(timeout);
  }, [message]);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [routeFilters, setRouteFilters] = useState<Record<string, string>>({});
  useEffect(() => {
    const q = new URLSearchParams(window.location.search),
      filters: Record<string, string> = {};
    for (const key of ['ownerId', 'source', 'createdFrom', 'createdTo']) {
      const v = q.get(key);
      if (v !== null) filters[key] = v;
    }
    const preset = q.get('preset');
    if (preset === 'leads') filters.lifecycle = 'lead';
    if (preset === 'qualified') filters.lifecycle = 'qualified';
    if (preset === 'unassigned') filters.unassigned = 'true';
    if (preset === 'unattended') filters.withoutFollowup = 'true';
    if (preset === 'openDeals') filters.hasOpenDeal = 'true';
    setRouteFilters(filters);
    setQuickFilter(
      filters.unassigned
        ? 'unassigned'
        : filters.withoutFollowup
          ? 'withoutFollowup'
          : filters.lifecycle || '',
    );
    if (q.get('create') === 'true') {
      setShowCreate(true);
      const url = new URL(window.location.href);
      url.searchParams.delete('create');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  }, []);
  const [contactDraft, setContactDraft] = useState<Contact | null>(null);
  const editBody = useCrmEditBody();
  const createRequestId = useRef('');
  const [contactDirty, setContactDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  function closeContact() {
    if (busy) return;
    if (contactDirty) {
      setConfirmClose(true);
      return;
    }
    setShowCreate(false);
    setEdit(null);
  }
  function discardContact() {
    createRequestId.current = '';
    setContactDirty(false);
    setConfirmClose(false);
    setShowCreate(false);
    setEdit(null);
  }
  const [selected, setSelected] = useState<Contact | null>(null);
  const [recordSection, setRecordSection] = useState('overview');
  const [profileDirty, setProfileDirty] = useState(false);
  const hasDraft = contactDirty || profileDirty;
  function confirmDiscard() {
    return !hasDraft || window.confirm(t('تجاهل التعديلات غير المحفوظة؟', 'Discard unsaved changes?'));
  }
  useCrmDraftGuard(hasDraft, t('تجاهل التعديلات غير المحفوظة؟', 'Discard unsaved changes?'), () => {
    setProfileDirty(false);
    discardContact();
  });
  function openRecord(contact: Contact) {
    const url = new URL(location.href);
    url.searchParams.set('contact', contact.id);
    history.pushState(history.state, '', url);
    setRecordSection('overview');
    setSelected(contact);
  }
  function closeRecord() {
    if (!confirmDiscard()) return;
    setProfileDirty(false);
    const url = new URL(location.href);
    url.searchParams.delete('contact');
    url.searchParams.delete('section');
    history.replaceState(history.state, '', url);
    setSelected(null);
  }
  useEffect(() => {
    let revision = 0;
    function readRecord() {
      const request = ++revision;
      const query = new URLSearchParams(location.search);
      const id = query.get('contact');
      setRecordSection(query.get('section') === 'tasks' ? 'tasks' : 'overview');
      if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
        setSelected(null);
        return;
      }
      api<Contact>('/crm/contacts/' + id)
        .then((contact) => {
          if (request === revision && new URLSearchParams(location.search).get('contact') === id)
            setSelected(contact);
        })
        .catch((error) => {
          if (request === revision && new URLSearchParams(location.search).get('contact') === id)
            setError(error.message);
        });
    }
    readRecord();
    window.addEventListener('popstate', readRecord);
    return () => {
      revision++;
      window.removeEventListener('popstate', readRecord);
    };
  }, []);
  const [viewMode, setViewMode] = useState('list');
  const [sort, setSort] = useState('latest');
  const [pageSize, setPageSize] = useState(25);
  const filter = new URLSearchParams({
    ...routeFilters,
    q,
    ...(channelId ? { channelId } : {}),
    ...(listId ? { listId } : {}),
    ...(sequenceId ? { sequenceId } : {}),
    ...(sequenceStatus ? { sequenceStatus } : {}),
    ...(consentStatus ? { consentStatus } : {}),
    archived: archiveFilter,
    ...(stage ? { lifecycle: stage } : {}),
    ...(tag ? { tag } : {}),
  });
  const hasContactFilters = Array.from(filter.entries()).some(([key, value]) =>
    key === 'archived' ? value !== 'active' : value.trim() !== '',
  );
  const contactsPath = `/crm/contacts?${filter}&page=${page}&limit=${pageSize}&sort=${sort}`;
  const contacts = useData<{ items: Contact[]; total: number }>(
    contactsPath,
    { items: [], total: 0 },
  );
  const [selectionPath, setSelectionPath] = useState('');
  const canSelect = canManage && searchDraft === q && !contacts.loading && !contacts.error && contacts.loadedPath === contactsPath;
  const bulkContacts = canSelect && selectionPath === contactsPath
    ? contacts.data.items.filter((contact) => selectedBulkIds.includes(contact.id))
    : [];
  const bulkIds = bulkContacts.map((contact) => contact.id);
  function selectBulk(update: (ids: string[]) => string[]) {
    if (!canSelect) return;
    setSelectionPath(contactsPath);
    setBulkIds((ids) => update(selectionPath === contactsPath ? ids : []));
  }
  useEffect(() => {
    setBulkIds([]);
    setBulkConfirmation(null);
  }, [contactsPath]);
  const editContact = (contact: Contact) => {
    setEdit(contact.id);
    setContactDraft(contact);
    setContactDirty(false);
  };
  const summary = useData<{
    total: number;
    retained: number;
    subscribed: number;
    in_sequences: number;
  }>(tab === 'contacts' ? '/crm/contacts-summary?' + filter : null, {
    total: 0,
    retained: 0,
    subscribed: 0,
    in_sequences: 0,
  });
  useEffect(() => {
    setPage(1);
    setBulkIds([]);
  }, [
    q,
    channelId,
    listId,
    sequenceId,
    sequenceStatus,
    consentStatus,
    stage,
    tag,
    archiveFilter,
    pageSize,
    sort,
  ]);
  const pipelines = useData<Pipeline[]>(tab === 'pipeline-settings' ? '/crm/pipelines' : null, []);
  const fields = useData<ContactField[]>('/crm/fields', []);
  const segments = useData<
    {
      id: string;
      name: string;
      filters: {
        q?: string;
        lifecycle?: string;
        tag?: string;
        archived?: string;
        channelId?: string;
        listId?: string;
        sequenceId?: string;
        sequenceStatus?: string;
        consentStatus?: string;
      };
    }[]
  >('/crm/segments', []);
  const duplicates = useData<{ kind: string; value: string; ids: string[]; count: number }[]>(
    tab === 'config' ? '/crm/contacts/duplicates' : null,
    [],
  );
  const team = useData<{ members: { user_id: string; full_name: string; email: string }[] }>(
    '/team',
    { members: [] },
  );
  useEffect(() => {
    const reload = () => {
      void contacts.reload();
    };
    window.addEventListener('boat:crm-imported', reload);
    return () => window.removeEventListener('boat:crm-imported', reload);
  }, [contacts.reload]);
  const refresh = () => {
    contacts.reload();
    summary.reload();
    overview.reload();
    fields.reload();
    segments.reload();
    duplicates.reload();
    pipelines.reload();
  };
  const actionLock=useRef(false);
  async function act(path: string, body?: unknown, method = 'POST') {
    if(actionLock.current)throw new Error(t('انتظر اكتمال العملية الحالية','Wait for the current operation to finish'));
    actionLock.current=true;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const r = await api(path, { method, body: body ? JSON.stringify(body) : undefined });
      if (path.startsWith('/crm/contacts')) window.dispatchEvent(new Event('boat:crm-changed'));
      setMessage(t('تم حفظ التغيير.', 'Change saved.'));
      refresh();
      return r;
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      actionLock.current=false;setBusy(false);
    }
  }
  async function removeFromCustomers(contact: Contact) {
    const permanently = Boolean(contact.archived_at);
    if (busy || !window.confirm(permanently
      ? t('حذف هذا العميل نهائيًا؟ لا يمكن استعادته بعد الحذف.', 'Permanently delete this customer? This cannot be undone.')
      : t('نقل هذا العميل إلى الأرشيف؟ يمكنك استعادته لاحقًا.', 'Move this customer to the archive? You can restore them later.')))
      return;
    const path = '/crm/contacts/' + contact.id;
    try {
      if (permanently) await act(path, undefined, 'DELETE');
      else await act(path + '/archive', { archived: true }, 'PATCH');
      selectBulk(ids => ids.filter(id => id !== contact.id));
      if (contacts.data.items.length === 1 && page > 1) setPage(page - 1);
      setMessage(permanently
        ? t('تم حذف العميل نهائيًا.', 'Customer permanently deleted.')
        : t('تم نقل العميل إلى الأرشيف.', 'Customer moved to the archive.'));
    } catch (error) {
      if (error instanceof Error && error.message.includes('linked history'))
        setError(t('العميل له سجلات مرتبطة. يمكنك إبقاؤه في الأرشيف.', 'This customer has linked history. Keep the customer archived.'));
    }
  }
  const exportOptions = [
    ['name', t('الاسم', 'Name')],
    ['email', t('البريد الإلكتروني', 'Email')],
    ['phone', t('الهاتف', 'Phone')],
    ['lifecycle', t('مرحلة العميل', 'Customer lifecycle')],
    ['tags', t('الوسوم', 'Tags')],
    ['owner_id', t('معرّف المسؤول', 'Owner ID')],
    ['lists', t('القوائم', 'Lists')],
    ['sequences', t('التسلسلات', 'Sequences')],
    ['consents', t('الموافقات التسويقية', 'Marketing consent')],
    ['created_at', t('تاريخ الإضافة', 'Added')],
    ['updated_at', t('آخر تحديث', 'Last updated')],
    ['archived_at', t('تاريخ الأرشفة', 'Archived at')],
    ...fields.data.map((field) => ['attribute:' + field.key, field.label]),
    ['attributes', t('كل بيانات الحقول المخصصة', 'All custom field data')],
  ];
  async function queueLargeExport(){
    if(!canManage||exportPending.current)return;
    exportPending.current=true;setExporting(true);setExportError('');
    try{
      const filters=Object.fromEntries(filter);
      filters.q=searchDraft;
      const job=await api<{id:string;total:number}>('/crm/jobs',{method:'POST',body:JSON.stringify({kind:'export',filters})});
      setExportOpen(false);setImportOpen(true);
      setMessage(t('تم إنشاء مهمة تصدير ثابتة للنتائج المطابقة ('+job.total+' عميل). تابعها في إدارة الملفات.','Snapshot export queued for '+job.total+' matching contacts. Track it in file management.'));
      window.dispatchEvent(new Event('boat:crm-jobs'));
    }catch(e){setExportError((e as Error).message);}
    finally{exportPending.current=false;setExporting(false);}
  }
  async function exportContacts() {
    if (exportPending.current || !exportFields.length) return;
    exportPending.current = true;
    setExporting(true);
    setExportError('');
    try {
      const r = await api<{ items: Contact[]; total: number }>(`/crm/contacts/export?${new URLSearchParams({ ...Object.fromEntries(filter), q: searchDraft })}`);
      if (r.total > r.items.length)
        throw new Error(
          t(
            canManage?'استخدم التصدير بالخلفية أدناه للنتائج الكبيرة.':'ضيّق التصفية إلى 10000 جهة اتصال أو أقل.',
            canManage?'Use the background export below for larger results.':'Narrow the filter to 10,000 contacts or fewer.',
          ),
        );
      const headers = exportOptions.map(([key]) => key).filter((key) => exportFields.includes(key));
      const rows = r.items.map((contact) => Object.fromEntries(headers.map((key) => {
        if (key === 'attributes') return [key, JSON.stringify(contact.attributes ?? {})];
        if (key.startsWith('attribute:')) {
          const value = contact.attributes?.[key.slice('attribute:'.length)];
          return [key, value && typeof value === 'object' ? JSON.stringify(value) : value];
        }
        const value = contact[key as keyof Contact];
        return [key, ['lists', 'sequences', 'consents'].includes(key)
          ? JSON.stringify(value ?? [])
          : value];
      })));
      download('contacts.csv', exportCsv(rows, headers));
      setExportOpen(false);
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      exportPending.current = false;
      setExporting(false);
    }
  }
  const [filtersOpen, setFiltersOpen] = useState(false);
  const tabs = [
    ['contacts', 'جهات الاتصال', 'Contacts'],
    ['pipeline-settings', 'خطوط المبيعات', 'Sales pipelines'],
    ['config', 'الحقول والشرائح', 'Fields & segments'],
  ];
  return (
    <main className={`${styles.page} ${design.workspace}`}>
      {selected && (
        <section className={product.record} data-crm-record aria-label={t('ملف العميل', 'Customer profile')}>
          <header>
            <Button  type="button" onClick={closeRecord}>
              {t('العودة للعملاء', 'Back to customers')}
            </Button>
          </header>
          <SubscriberProfile
            key={selected.id + recordSection}
            contactId={selected.id}
            fullPage
            initialTab={recordSection}
            canManage={canManage}
            onDraftChange={setProfileDirty}
            onDeleted={workspace.data.role === 'owner' ? () => {
              closeRecord();
              setError('');
              setMessage(t('تم حذف العميل نهائيًا.', 'Customer permanently deleted.'));
              void contacts.reload();
              void summary.reload();
            } : undefined}
            onChanged={() => {
              void contacts.reload();
              void summary.reload();
              void overview.reload();
            }}
          />
        </section>
      )}
      <div className={product.list} hidden={!!selected}>
        <header className={`${styles.heading} ${design.heading}`}>
          <div>
            <h1>
              <span className={design.headingIcon}>
                <NavIcon name="crm" />
              </span>
              {initialTab === 'config'
                ? t('الإعدادات المتقدمة', 'Advanced settings')
                : t('العملاء', 'Customers')}
            </h1><p className={design.pageIntro}>{tab==='contacts'?t('إدارة قاعدة العملاء وعلاقاتهم التجارية','Manage customer records and relationships'):t('إعداد أدوات إدارة علاقات العملاء','Configure customer relationship tools')}</p>
          </div>
          <div className={styles.headActions}>
            {tab === 'contacts' && (
              <Link className="btn" href="/dashboard/crm/tasks?ownerId=me">
                <NavIcon name="calendar" />
                {t('مهامي', 'My tasks')}
              </Link>
            )}
            <Button
              variant="primary"
              onClick={() => {
                setEdit(null);
                setContactDraft(null);
                setShowCreate(true);
                setTab('contacts');
              }}
            >
              <NavIcon name="plus" />
              {t('إضافة عميل', 'Add customer')}
            </Button>
            <div className={styles.dropdown} data-subscriber-menu>
              <Button
                
                type="button"
                aria-expanded={headMenu === 'manage'}
                onClick={() => setHeadMenu(headMenu === 'manage' ? null : 'manage')}
              >
                <NavIcon name="settings" />
                {t('إدارة', 'Manage')}
                <NavIcon name="chevron" />
              </Button>
              {headMenu === 'manage' && (
                <div className={styles.dropdownMenu}>
                  <button
                    type="button"
                    onClick={() => {
                      setHeadMenu(null);
                      setExportError('');
                      setExportOpen(true);
                    }}
                  >
                    <NavIcon name="export"/> {t('تصدير CSV', 'Export CSV')}
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeadMenu(null);
                        setImportOpen(true);
                      }}
                    >
                      <NavIcon name="export"/> {t('استيراد وإدارة الملفات', 'Import and manage files')}
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeadMenu(null);
                        setDuplicateOpen(true);
                      }}
                    >
                      <NavIcon name="copy"/> {t('ملفات مكررة ودمج', 'Duplicates and merge')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setHeadMenu(null);
                      refresh();
                    }}
                  >
                    <NavIcon name="refresh"/> {t('تحديث القائمة', 'Refresh list')}
                  </button>
                  <Link href="/dashboard/crm/pipeline">{t('فرص البيع', 'Pipeline')}</Link>
                  <Link href="/dashboard/crm/tasks">{t('المتابعات', 'Follow-ups')}</Link>
                  <Link href="/dashboard/crm/advanced">{t('الإعدادات المتقدمة', 'Advanced settings')}</Link>
                  <Link href="/dashboard/crm/lists">{t('القوائم', 'Lists')}</Link>
                </div>
              )}
            </div>
          </div>
        </header>
        {tab !== 'contacts' && (
          <nav className={styles.navigation}>
            <Button  onClick={() => setTab('contacts')}>
              {t('العودة للعملاء', 'Back to customers')}
            </Button>
            <span>{t(...(tabs.find(([key]) => key === tab)?.slice(1) as [string, string]))}</span>
          </nav>
        )}
        <Dialog
          open={exportOpen}
          onClose={() => { if (!exporting) setExportOpen(false); }}
          title={t('حقول تصدير العملاء', 'Customer export fields')}
        >
          <form onSubmit={(event) => { event.preventDefault(); void exportContacts(); }}>
            <fieldset className={product.formFields} disabled={exporting}>
              <legend>{t('الحقول', 'Fields')}</legend>
              {exportOptions.map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={exportFields.includes(key)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setExportFields((current) => checked
                        ? [...current, key]
                        : current.filter((field) => field !== key));
                    }}
                  />{' '}{label}
                </label>
              ))}
            </fieldset>
            {exportError && <p role="alert">{exportError}</p>}
            <Button type="submit"  disabled={exporting || !exportFields.length}>
              {exporting ? t('جارٍ التصدير…', 'Exporting…') : t('تنزيل CSV', 'Download CSV')}
            </Button>
            {canManage&&<section className="stack">
              <p className="muted">{t('للنتائج الكبيرة حتى 50,000 عميل: أنشئ لقطة ثابتة بالفلتر الحالي. يتضمن الملف الأساسي وJSON بيانات الهوية والوسوم والحقول المخصصة وتاريخ الأرشفة؛ لا يطبق اختيار أعمدة CSV أعلاه.','For large results up to 50,000 contacts: freeze a snapshot using the current filter. The standard file and JSON include identity, tags, custom fields and archive data; the CSV column selection above does not apply.')}</p>
              <Button type="button"  disabled={exporting} onClick={()=>void queueLargeExport()}>{t('تصدير بالخلفية','Background export')}</Button>
            </section>}
          </form>
        </Dialog>
        <Dialog
          open={importOpen}
          onClose={() => setImportOpen(false)}
          title={t('تصدير واستيراد العملاء', 'Customer import and export')}
        >
          {canManage && (
            <>
              <CrmImport />
              <CrmJobs />
            </>
          )}
        </Dialog>
        <Dialog
          open={duplicateOpen}
          onClose={() => {
            if (!busy) setDuplicateOpen(false);
          }}
          title={t('ملفات مكررة ودمج', 'Duplicates and merge')}
        >
          {canManage && duplicateOpen && <ContactLifecycle act={act} busy={busy} />}
        </Dialog>
        {(error ||
          contacts.error ||
          fields.error ||
          segments.error) && (
          <p className="notice error" role="alert">
            {error ||
              contacts.error ||
                      fields.error ||
              segments.error}
          </p>
        )}
        {message && (
          <div className={design.customerToast}>
            <NavIcon name="circleCheck" />
            <span role="status">{message}</span>
            <Button  type="button" aria-label={t('إغلاق الإشعار', 'Dismiss notification')}
              onClick={() => setMessage('')}><NavIcon name="close" /></Button>
          </div>
        )}
        {tab === 'contacts' &&
          Object.keys(routeFilters).some(
            (key) => !quickFilter || !['lifecycle', 'unassigned', 'withoutFollowup'].includes(key),
          ) && (
            <p className="notice" role="status">
              {t('فلاتر نشطة', 'Active filters')}{' '}
              <Button
                
                onClick={() => {
                  setRouteFilters({});
                  setQuickFilter('');
                  setPage(1);
                }}
              >
                {t('مسح فلاتر العرض', 'Clear view filters')}
              </Button>
            </p>
          )}
        {tab === 'contacts' && (
          <>
            <section className={design.customerStats} aria-label={t('مؤشرات قاعدة العملاء ضمن صلاحياتك','Customer database metrics in your scope')}>
              {overview.error&&<p className="notice error" role="alert">{overview.error} <Button  onClick={()=>void overview.reload()}>{t('إعادة المحاولة','Retry')}</Button></p>}
              <div className={design.metricStrip}>
                {([
                  ['total',t('إجمالي العملاء','Total customers'),'crm',''],
                  ['qualified',t('عملاء مؤهلون','Qualified customers'),'flag','qualified'],
                  ['unassigned',t('دون مسؤول','Unassigned'),'userClock','unassigned'],
                  ['unattended',t('دون متابعة','No open follow-up'),'calendar','unattended']
                ] as const).map(([key,label,icon,preset])=><button type="button" key={key} className={design.metricTile} data-tone={key} onClick={()=>{applySearch('');setChannelId('');setListId('');setSequenceId('');setSequenceStatus('');setConsentStatus('');setTag('');setArchiveFilter('active');setRouteFilters(preset==='qualified'?{lifecycle:'qualified'}:preset==='unassigned'?{unassigned:'true'}:preset==='unattended'?{withoutFollowup:'true'}:{});setStage('');setQuickFilter(preset==='unattended'?'withoutFollowup':preset);setPage(1);}}>
                  <span><NavIcon name={icon}/>{label}</span><strong>{overview.loading?'…':overview.error||!overview.data?'—':overview.data.contacts[key].toLocaleString()}</strong>
                </button>)}
              </div>
              <details className={design.marketingSummary}><DisclosureSummary>{t('إحصائيات التسويق ضمن نتائج التصفية','Marketing statistics for filtered results')}</DisclosureSummary>
                {summary.error&&<p className="notice error">{summary.error}</p>}
                <div>{(['retained','subscribed','in_sequences'] as const).map(key=><span key={key}>{key==='retained'?t('نشطون','Retained'):key==='subscribed'?t('موافقة تسويق','Marketing opt-ins'):t('تسلسلات نشطة','Active sequences')}: <strong>{summary.loading?'…':summary.error?'—':summary.data[key]}</strong></span>)}</div>
              </details>
            </section>
            <div className={design.filterPanel} id="customer-filters" hidden={!filtersOpen}>
              <section
                className={styles.filters}
                aria-label={t('تصفية العملاء', 'Customer filters')}
              >
                <FieldSelect
                  aria-label={t('القناة', 'Channel')}
                  value={filterChannels.data.find((c) => c.id === channelId)?.type || ''}
                  onChange={(e) => {
                    setChannelId(
                      filterChannels.data.find((c) => c.type === e.target.value)?.id || '',
                    );
                  }}
                >
                  <option value="">{t('كل القنوات', 'All channels')}</option>
                  {[...new Set(filterChannels.data.map((c) => c.type))].map((type) => (
                    <option key={type}>{type}</option>
                  ))}
                </FieldSelect>
                <FieldSelect
                  aria-label={t('الحساب', 'Account')}
                  value={channelId}
                  onChange={(e) => setChannelId(e.target.value)}
                >
                  <option value="">{t('كل الحسابات', 'All accounts')}</option>
                  {filterChannels.data.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {channel.name}
                    </option>
                  ))}
                </FieldSelect>
                <FieldInput
                  aria-label={t('الوسم', 'Label')}
                  list="crm-known-tags"
                  placeholder={t('كل الوسوم', 'All labels')}
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                />
                <datalist id="crm-known-tags">
                  {[...new Set(contacts.data.items.flatMap((contact) => contact.tags))]
                    .sort()
                    .map((label) => (
                      <option key={label}>{label}</option>
                    ))}
                </datalist>
                <FieldSelect
                  aria-label={t('القائمة', 'List')}
                  value={listId}
                  onChange={(e) => setListId(e.target.value)}
                >
                  <option value="">{t('كل القوائم', 'All lists')}</option>
                  {filterLists.data.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.name}
                    </option>
                  ))}
                </FieldSelect>
                <FieldSelect
                  aria-label={t('التسلسل', 'Sequence')}
                  value={sequenceId}
                  onChange={(e) => setSequenceId(e.target.value)}
                >
                  <option value="">{t('كل التسلسلات', 'All sequences')}</option>
                  {filterSequences.data.map((sequence) => (
                    <option key={sequence.id} value={sequence.id}>
                      {sequence.name}
                    </option>
                  ))}
                </FieldSelect>
                <FieldSelect
                  aria-label={t('حالة العميل', 'Customer status')}
                  value={archiveFilter}
                  onChange={(e) => setArchiveFilter(e.target.value)}
                >
                  <option value="active">{t('نشط', 'Active')}</option>
                  <option value="archived">{t('مؤرشف', 'Archived')}</option>
                  <option value="all">{t('الكل', 'All Status')}</option>
                </FieldSelect>
              </section>
              <div className={styles.filterActions}>
                <Button  type="button" onClick={() => setToolsOpen(true)}>
                  {t('إضافة فلتر', 'Add Filter')}
                </Button>
                <span>
                  {contacts.data.total} {t('نتيجة', 'customers')}
                </span>
                <Button
                  type="button"
                  
                  onClick={() => {
                    applySearch('');
                    setRouteFilters({});
                    setQuickFilter('');
                    setStage('');
                    setTag('');
                    setArchiveFilter('active');
                    setChannelId('');
                    setListId('');
                    setSequenceId('');
                    setSequenceStatus('');
                    setConsentStatus('');
                    setPage(1);
                  }}
                >
                  {t('مسح التصفية', 'Clear All')}
                </Button>
              </div>
            </div>
            <Dialog
              open={toolsOpen}
              onClose={() => setToolsOpen(false)}
              title={t('الفلاتر والإجراءات الجماعية', 'Filters and Bulk Actions')}
            >
              <Link href="/dashboard/crm/work" className="btn">
                {t('إدارة المبيعات والمتابعات المتقدمة', 'Manage sales and follow-ups')}
              </Link>
              <Link href="/dashboard/crm/lists" className="btn">
                {t('قوائم العملاء', 'Customer lists')}
              </Link>
              <div className="form-grid">
                <label className="field">
                  {t('مرحلة العميل', 'Lifecycle')}
                  <FieldSelect value={stage} onChange={(e) => setStage(e.target.value)}>
                    <option value="">{t('الكل', 'All')}</option>
                    {['lead', 'qualified', 'customer', 'inactive'].map((value) => (
                      <option key={value} value={value}>
                        {statusLabel(value, t)}
                      </option>
                    ))}
                  </FieldSelect>
                </label>
                <label className="field">
                  {t('حالة التسلسل', 'Sequence status')}
                  <FieldSelect
                    value={sequenceStatus}
                    onChange={(e) => setSequenceStatus(e.target.value)}
                  >
                    <option value="">{t('الكل', 'All')}</option>
                    {['active', 'completed', 'stopped'].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </FieldSelect>
                </label>
                <label className="field">
                  {t('موافقة التسويق', 'Marketing consent')}
                  <FieldSelect value={consentStatus} onChange={(e) => setConsentStatus(e.target.value)}>
                    <option value="">{t('الكل', 'All')}</option>
                    {['opted_in', 'opted_out', 'unknown'].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </FieldSelect>
                </label>
              </div>
              <div className="form-actions">
                <FieldSelect
                  aria-label={t('ترتيب العملاء', 'Sort customers')}
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                >
                  <option value="latest">{t('الأحدث', 'Latest')}</option>
                  <option value="oldest">{t('الأقدم', 'Oldest')}</option>
                  <option value="name">{t('الاسم', 'Name')}</option>
                </FieldSelect>
                <Button
                  
                  type="button"
                  aria-pressed={viewMode === 'list'}
                  onClick={() => setViewMode('list')}
                >
                  <span className={design.viewLabel}>{t('عرض القائمة', 'List view')}</span>
                  <NavIcon name="list" />
                </Button>
                <Button
                  
                  type="button"
                  aria-pressed={viewMode === 'grid'}
                  onClick={() => setViewMode('grid')}
                >
                  <span className={design.viewLabel}>{t('عرض البطاقات', 'Card view')}</span>
                  <NavIcon name="grid" />
                </Button>
              </div>
              <details className="col-picker">
                <DisclosureSummary className="btn">{t('الأعمدة', 'Columns')}</DisclosureSummary>
                <div className="col-picker-menu">
                  {COLUMNS.map((column) => (
                    <label key={column}>
                      <input
                        type="checkbox"
                        checked={cols.includes(column)}
                        onChange={(e) => toggleCol(column, e.target.checked)}
                      />
                      {
                        {
                          contact: t('التواصل', 'Contact'),
                          lifecycle: t('المرحلة', 'Lifecycle'),
                          tags: t('الوسوم', 'Labels'),
                          id: t('المعرّف', 'ID'),
                        }[column]
                      }
                    </label>
                  ))}
                </div>
              </details>

              {canManage && bulkIds.length > 0 && (
                <form
                  className="card space-y-3"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    const lifecycle = String(data.get('lifecycle') || '');
                    const owner = String(data.get('owner') || '');
                    if (!canSelect || !bulkIds.length || busy || bulkPending.current) return;
                    const scope = t(
                      `تطبيق التعديلات على ${bulkIds.length} عميل محدد في الصفحة ${page}؟`,
                      `Apply changes to ${bulkIds.length} selected customers on page ${page}?`,
                    );
                    setBulkConfirmation({scope,names:bulkContacts.map(contact=>contact.name),path:contactsPath,ids:[...bulkIds],run:async()=>{
                    if(bulkPending.current)return;
                    bulkPending.current = true;
                    try {
                      await act('/crm/contacts/bulk', {
                        ids: bulkIds,
                        expectedVersions: Object.fromEntries(bulkContacts.map((contact) => [contact.id, contact.updated_at])),
                        attributes: Object.fromEntries(
                          fields.data
                            .filter((field) => data.get('apply-' + field.key))
                            .map((field) => {
                              const value = String(data.get('custom-' + field.key) || '');
                              return [
                                field.key,
                                value === ''
                                  ? null
                                  : field.type === 'number'
                                    ? Number(value)
                                    : field.type === 'boolean'
                                      ? value === 'true'
                                      : value,
                              ];
                            }),
                        ),
                        ...(lifecycle ? { lifecycle } : {}),
                        ...(owner ? { ownerId: owner === 'unassigned' ? null : owner } : {}),
                        addTags: String(data.get('tags') || '')
                          .split(',')
                          .map((tag) => tag.trim())
                          .filter(Boolean),
                      });
                      setBulkIds([]);
                    } catch {
                      /* Shared error banner. */
                    } finally {
                      bulkPending.current = false;
                    }
                    }});
                  }}
                >
                  <h2>
                    {t('تعديل العملاء المحددين', 'Edit selected contacts')} ({bulkIds.length})
                  </h2>
                  <p>{t('الصفحة', 'Page')} {page} · {bulkContacts.map((contact) => contact.name).join('، ')}</p>
                  <div className="form-grid">
                    <label className="field">
                      {t('المرحلة', 'Lifecycle')}
                      <FieldSelect name="lifecycle">
                        <option value="">{t('دون تغيير', 'Keep current')}</option>
                        {['lead', 'qualified', 'customer', 'inactive'].map((value) => (
                          <option key={value} value={value}>
                            {statusLabel(value, t)}
                          </option>
                        ))}
                      </FieldSelect>
                    </label>
                    <label className="field">
                      {t('المسؤول', 'Owner')}
                      <FieldSelect name="owner">
                        <option value="">{t('دون تغيير', 'Keep current')}</option>
                        <option value="unassigned">{t('إلغاء التعيين', 'Unassign')}</option>
                        {team.data.members.map((member) => (
                          <option key={member.user_id} value={member.user_id}>
                            {member.full_name || member.email}
                          </option>
                        ))}
                      </FieldSelect>
                    </label>
                    <label className="field">
                      {t('إضافة وسوم مفصولة بفاصلة', 'Add comma-separated tags')}
                      <FieldInput name="tags" />
                    </label>
                  </div>
                  <fieldset className="form-grid">
                    <legend>
                      {t(
                        'حقول مخصصة (حدد ما تريد تغييره فقط)',
                        'Custom fields (select only fields to change)',
                      )}
                    </legend>
                    {fields.data.map((field) => (
                      <label className="field" key={field.key}>
                        <span>
                          <input type="checkbox" name={'apply-' + field.key} /> {field.label}
                        </span>
                        {field.type === 'boolean' ? (
                          <FieldSelect name={'custom-' + field.key}>
                            <option value="">{t('مسح القيمة', 'Clear value')}</option>
                            <option value="true">{t('نعم', 'Yes')}</option>
                            <option value="false">{t('لا', 'No')}</option>
                          </FieldSelect>
                        ) : (
                          <input
                            name={'custom-' + field.key}
                            type={
                              field.type === 'number'
                                ? 'number'
                                : field.type === 'date'
                                  ? 'date'
                                  : 'text'
                            }
                            step={field.type === 'number' ? 'any' : undefined}
                            maxLength={2000}
                          />
                        )}
                      </label>
                    ))}
                  </fieldset>
                  <Button variant="primary" disabled={busy || !bulkIds.length}>
                    {t('تطبيق على المحددين', 'Apply to selected')}
                  </Button>
                  <Button type="button"  onClick={() => setBulkIds([])}>
                    {t('مسح التحديد', 'Clear selection')}
                  </Button>
                </form>
              )}
            </Dialog>
            {bulkConfirmation && <ConfirmDialog open title={t('تأكيد التعديل الجماعي','Confirm bulk edit')} confirmLabel={t('تطبيق التعديلات','Apply changes')} onClose={()=>setBulkConfirmation(null)} onConfirm={()=>{
              const selected=bulkConfirmation;
              setBulkConfirmation(null);
              if(!canSelect||busy||selected.path!==contactsPath||JSON.stringify(selected.ids)!==JSON.stringify(bulkIds))return;
              void selected.run();
            }}>
              <p>{bulkConfirmation.scope}</p>
              <ul className="product-confirm-list">{bulkConfirmation.names.map((name,i)=><li key={bulkConfirmation.ids[i]}>{name}</li>)}</ul>
            </ConfirmDialog>}
            <div className={styles.workspace}>
              <section
                className={styles.subscriberList}
                data-crm-customers
                data-view={viewMode}
                aria-busy={contacts.loading || searchDraft !== q}
              >
                <div className={design.directoryToolbar}>            {tab === 'contacts' && (
              <div className={`${styles.searchTools} ${design.searchBar} ${design.customerSearch}`}>
                <NavIcon name="search" />
                <SearchInput
                  aria-label={t('بحث عن عميل', 'Search customers')}
                  placeholder={t(
                    'بحث بالاسم أو الهاتف أو البريد…',
                    'Search by name, phone or email…',
                  )}
                  value={searchDraft}
                  onChange={(e) => {
                    setSearchDraft(e.target.value);
                    setBulkIds([]);
                  }}
                />
                <Button
                  type="button"
                  
                  aria-expanded={filtersOpen}
                  aria-controls="customer-filters"
                  onClick={() => setFiltersOpen(!filtersOpen)}
                >
                  <NavIcon name="filter" />
                  {t('التصفية', 'Filters')}
                </Button>
              </div>
            )}
<Button  type="button" onClick={refresh}><NavIcon name="refresh"/>{t('تحديث','Refresh')}</Button></div>
                <div className={`${styles.listToolbar} ${design.customerToolbar}`}>
                  <label>
                    <input
                      type="checkbox"
                      checked={
                        contacts.data.items.length > 0 &&
                        contacts.data.items.every((contact) => bulkIds.includes(contact.id))
                      }
                      disabled={!canSelect}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        selectBulk(() => checked ? contacts.data.items.map((contact) => contact.id) : []);
                      }}
                    />
                    {t('تحديد عملاء الصفحة', 'Select this page')}
                  </label>
                  <span>
                    <span role="status">{bulkIds.length > 0 ? `${bulkIds.length} ${t('محدد', 'selected')}` : ''}</span>
                  </span>
                  {canManage && bulkIds.length > 0 && (
                    <Button  onClick={() => setToolsOpen(true)}>
                      {t('إجراءات جماعية', 'Bulk Actions')}
                      <NavIcon name="chevron" />
                    </Button>
                  )}
                  <Button  onClick={() => setToolsOpen(true)}>
                    {t('خيارات', 'Options')}
                    <NavIcon name="chevron" />
                  </Button>
                  <div
                    className={design.quickFilters}
                    role="group"
                    aria-label={t('فلاتر سريعة', 'Quick filters')}
                  >
                    {[
                      ['', t('الكل', 'All'), 'list'],
                      ['lead', t('عملاء محتملون', 'Leads'), 'user'],
                      ['qualified', t('عملاء مؤهلون', 'Qualified'), 'flag'],
                      ['unassigned', t('دون مسؤول', 'Unassigned'), 'userClock'],
                      ['withoutFollowup', t('دون متابعة مفتوحة', 'No open follow-up'), 'calendar'],
                    ].map(([value, label, icon]) => (
                      <Button
                        type="button"
                        key={value}
                        
                        aria-pressed={archiveFilter === 'active' && quickFilter === value && !stage}
                        onClick={() => {
                          setArchiveFilter('active');
                          chooseQuickFilter(value);
                        }}
                      >
                        <NavIcon name={icon} />{label}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      
                      aria-pressed={archiveFilter === 'archived'}
                      onClick={() => {
                        chooseQuickFilter('');
                        setArchiveFilter('archived');
                      }}
                    >
                      <NavIcon name="archive" />{t('الأرشيف', 'Archived')}
                    </Button>
                  </div>
                </div>
                <div className={`${styles.tableScroll} product-table-region`} tabIndex={0} role="region" aria-label={t('جدول العملاء','Customers table')}>
                  <table className={`product-table ${design.contactTable}`}>
                    <thead>
                      <tr>
                        <th>{t('تحديد', 'Select')}</th>
                        <th>{t('العميل', 'Customer')}</th>
                        <th>{t('الحالة والمرحلة', 'Status and stage')}</th>
                        <th>{t('المصدر', 'Source')}</th>
                        <th>{t('المسؤول', 'Owner')}</th>
                        <th>{t('آخر تحديث للملف', 'Profile updated')}</th>
                        <th>{t('الإجراءات', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contacts.data.items.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={t('تحديد ', 'Select ') + c.name}
                              checked={bulkIds.includes(c.id)}
                              disabled={!canSelect || (!bulkIds.includes(c.id) && bulkIds.length >= 100)}
                              onChange={(event) => {
                                const checked = event.currentTarget.checked;
                                selectBulk((ids) => checked ? [...ids, c.id] : ids.filter((id) => id !== c.id));
                              }}
                            />
                          </td>
                          <td>
                            <div className={styles.identity}>
                              <span
                                className={styles.rowAvatar}
                                data-customer-avatar
                                aria-hidden="true"
                              >
                                {/^(visitor|زائر)$/i.test(c.name.trim())?<NavIcon name="user"/>:c.name.slice(0,2)}
                              </span>
                              <div>
                                <button
                                  className={styles.subscriberName}
                                  data-customer-name
                                  onClick={() => {
                                    openRecord(c);
                                  }}
                                >
                                  {/^(visitor|زائر)$/i.test(c.name.trim()) ? t('زائر','Visitor') + ' #' + c.id.slice(0,6) : c.name}
                                </button>
                                {cols.includes('contact') && (
                                  <small dir="auto">{c.phone || c.email || t('لا توجد بيانات تواصل','No contact details')}</small>
                                )}
                                {cols.includes('tags') && (
                                  <div className={styles.inlineTags} data-customer-tags>
                                    {c.tags.map((x) => (
                                      <button
                                        type="button"
                                        key={x}
                                        title={t('تصفية بهذا الوسم', 'Filter by this label')}
                                        onClick={() => {
                                          setTag(x);
                                          setPage(1);
                                        }}
                                      >
                                        {x}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {cols.includes('id') && <small dir="ltr">{c.id}</small>}
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className={styles.statePills} data-customer-state>
                              <span data-tone={c.archived_at ? 'muted' : 'green'}>
                                {c.archived_at ? t('مؤرشف', 'Archived') : t('نشط', 'Active')}
                              </span>
                              {cols.includes('tags') && (
                                <span
                                  data-tone={
                                    (c.consents || []).some(
                                      (consent) =>
                                        (!channelId || consent.channelId === channelId) &&
                                        consent.status === 'opted_in',
                                    )
                                      ? 'blue'
                                      : 'muted'
                                  }
                                >
                                  {(c.consents || []).some(
                                    (consent) =>
                                      (!channelId || consent.channelId === channelId) &&
                                      consent.status === 'opted_in',
                                  )
                                    ? t('مشترك', 'Subscribed')
                                    : t('موافقة غير موثقة', 'No opt-in')}
                                </span>
                              )}
                                {cols.includes('lifecycle') && (
                                  <span className={design.customerBrief} data-lifecycle={c.lifecycle}>
                                    <NavIcon name={lifecycleIcons[c.lifecycle] ?? 'user'} />
                                    {statusLabel(c.lifecycle, t)}
                                  </span>
                                )}

                            </div>
                          </td>
                          <td><span className={design.sourceText}>{String(c.attributes?.source || t('غير محدد','Not recorded'))}</span></td>
                          <td><span className={design.customerOwner} data-unassigned={!c.owner_id}>{team.data.members.find(m=>m.user_id===c.owner_id)?.full_name || (c.owner_id ? t('غير متاح','Unavailable') : t('دون مسؤول','Unassigned'))}</span></td>
                          <td><time dateTime={c.updated_at}>{new Date(c.updated_at).toLocaleDateString()}</time></td>
                          <td>
                            <div className={styles.rowActions} data-customer-actions>
                              <Button
                                type="button"
                                
                                aria-label={t('فتح ملف ', 'Open profile for ') + c.name}
                                title={t('فتح الملف', 'Open profile')}
                                onClick={() => {
                                  openRecord(c);
                                }}
                              >
                                <NavIcon name="user" />
                                <span>{t('فتح الملف', 'Open profile')}</span>
                              </Button>
                              <details data-action-menu className={design.contactActions}><DisclosureSummary className="btn"><NavIcon name="moreVertical"/>{t('المزيد','More')}</DisclosureSummary><div>
                              <Button
                                type="button"
                                
                                aria-label={t('تعديل: ', 'Edit: ') + c.name}
                                title={t('تعديل', 'Edit')}
                                onClick={() => editContact(c)}
                              >
                                <NavIcon name="edit" />
                                <span>{t('تعديل', 'Edit')}</span>
                              </Button>
                              {(!c.archived_at ? canManage : workspace.data.role === 'owner') && (
                                <Button
                                  type="button"
                                  
                                  data-customer-remove
                                  data-permanent={Boolean(c.archived_at)}
                                  aria-label={c.archived_at ? t('حذف نهائي', 'Delete permanently') : t('أرشفة', 'Archive')}
                                  title={c.archived_at ? t('حذف نهائي', 'Delete permanently') : t('أرشفة', 'Archive')}
                                  disabled={busy}
                                  onClick={() => void removeFromCustomers(c)}
                                >
                                  <NavIcon name={c.archived_at ? 'trash' : 'archive'} />
                                  <span>{c.archived_at ? t('حذف نهائي', 'Delete permanently') : t('أرشفة', 'Archive')}</span>
                                </Button>
                              )}
                              </div></details>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {contacts.loading || searchDraft !== q || (!contacts.error && contacts.loadedPath !== contactsPath) ? (
                    <p className="empty">{t('جارٍ التحميل…', 'Loading…')}</p>
                  ) : (
                    !contacts.error && !contacts.data.items.length && (
                      <p className="empty" role="status">
                        {hasContactFilters
                          ? t(
                              'لا توجد نتائج مطابقة. غيّر البحث أو الفلاتر وحاول مرة أخرى.',
                              'No matching customers. Change your search or filters and try again.',
                            )
                          : t(
                              'أضف أول عميل، أو استورد قائمة جهات اتصالك.',
                              'Add your first contact or import your contact list.',
                            )}
                      </p>
                    )
                  )}
                </div>
                <footer className={`${styles.listFooter} ${design.customerPagination}`}>
                  {!contacts.loading && <span>
                    {t('عرض','Showing')} {contacts.data.total ? (page-1)*pageSize+1 : 0}–{Math.min(page*pageSize,contacts.data.total)} {t('من','of')} {contacts.data.total.toLocaleString()}
                  </span>}
                  <label>
                    {t('الصفوف', 'Rows')}{' '}
                    <FieldSelect value={pageSize} onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}>
                      {[10, 25, 50, 100].map((size) => (
                        <option key={size}>{size}</option>
                      ))}
                    </FieldSelect>
                  </label>
                  <Button
                    
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    {t('السابق', 'Previous')}
                  </Button>
                  <span>{page}</span>
                  <Button
                    
                    type="button"
                    disabled={page * pageSize >= contacts.data.total}
                    onClick={() => setPage(page + 1)}
                  >
                    {t('التالي', 'Next')}
                  </Button>
                </footer>
              </section>
            </div>

            <Dialog
              open={showCreate || !!edit}
              onClose={closeContact}
              title={edit ? t('تعديل العميل', 'Edit contact') : t('إضافة عميل', 'Add contact')}
              className={product.editorDialog}
            >
              {(showCreate || edit) && (
                <ContactEditor
                  key={edit || 'create'}
                  contact={contactDraft}
                  fields={fields.data}
                  members={team.data.members}
                  onCancel={closeContact}
                  onDirty={() => setContactDirty(true)}
                  onSave={async (draft) => {
                    if (!edit && !createRequestId.current) createRequestId.current = crypto.randomUUID();
                    const saved = await act(
                      '/crm/contacts' + (edit ? '/' + edit + '/profile' : ''),
                      edit ? editBody(edit, draft) : { ...draft, requestId: createRequestId.current },
                      edit ? 'PATCH' : 'POST',
                    );
                    setMessage(edit ? t('تم تحديث بيانات العميل.', 'Customer details updated.') : t('تم إضافة العميل.', 'Customer added.'));
                    discardContact();
                    setContactDraft(null);
                    if (!edit) openRecord(saved as Contact);
                  }}
                />
              )}
            </Dialog>
            <Dialog
              open={confirmClose}
              onClose={() => setConfirmClose(false)}
              title={t('تجاهل التغييرات؟', 'Discard changes?')}
            >
              <p>
                {t(
                  'لم يتم حفظ بيانات العميل. يمكنك العودة لإكمالها أو تجاهل التعديلات.',
                  'This contact has unsaved changes. Keep editing or discard your changes.',
                )}
              </p>
              <div className="form-actions">
                <Button variant="primary" onClick={() => setConfirmClose(false)}>
                  {t('متابعة التعديل', 'Keep editing')}
                </Button>
                <Button  onClick={discardContact}>
                  {t('تجاهل التغييرات', 'Discard changes')}
                </Button>
              </div>
            </Dialog>
          </>
        )}
        {tab === 'pipeline-settings' && canManage && (
          <>
            <section className="card space-y-4">
              <h2>{t('إدارة مراحل المبيعات', 'Manage sales stages')}</h2>
              <p className="text-sm text-slate-500">
                {t(
                  'عند إزالة مرحلة تحتوي صفقات، اختر المرحلة البديلة قبل الحفظ.',
                  'When removing a stage with deals, choose its replacement before saving.',
                )}
              </p>
              {pipelines.data.map((pipeline) => (
                <details key={pipeline.id} className="rounded-xl border p-4">
                  <DisclosureSummary className="cursor-pointer font-semibold">
                    {pipeline.name}
                  </DisclosureSummary>
                  <form
                    className="stack mt-4"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      await act(
                        '/crm/pipelines/' + pipeline.id + '/owner',
                        {
                          ownerId: form.get('owner') || null,
                          revision: pipeline.ownership_revision,
                          transferOpenDeals: form.has('transfer'),
                        },
                        'PATCH',
                      ).catch(() => {});
                    }}
                  >
                    <label className="field">
                      {t('مسؤول خط المبيعات', 'Pipeline owner')}
                      <FieldSelect
                        name="owner"
                        key={pipeline.ownership_revision}
                        defaultValue={pipeline.owner_id || ''}
                      >
                        <option value="">{t('بدون مسؤول', 'Unassigned')}</option>
                        {team.data.members.map((member) => (
                          <option key={member.user_id} value={member.user_id}>
                            {member.full_name || member.email}
                          </option>
                        ))}
                      </FieldSelect>
                    </label>
                    <label>
                      <input type="checkbox" name="transfer" />{' '}
                      {t(
                        'نقل الصفقات المفتوحة التابعة للمسؤول السابق فقط (يشمل غير المعيّنة إذا كان الخط بدون مسؤول)',
                        'Also transfer open deals owned by the previous pipeline owner (includes unassigned deals if the pipeline was unassigned)',
                      )}
                    </label>
                    <Button  disabled={busy}>
                      {t('حفظ المسؤول', 'Save ownership')}
                    </Button>
                  </form>
                  <form
                    className="mt-4 space-y-3"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      const stages = form.getAll('stage').map((value) => String(value).trim());
                      const replacements = Object.fromEntries(
                        pipeline.stages
                          .map((stage, index) => [
                            stage,
                            String(form.get('replacement-' + index) || ''),
                          ])
                          .filter(([, value]) => value),
                      );
                      try {
                        await act(
                          '/crm/pipelines/' + pipeline.id,
                          { name: form.get('name'), stages, replacements },
                          'PATCH',
                        );
                      } catch {
                        /* Shared error banner. */
                      }
                    }}
                  >
                    <label className="field">
                      {t('الاسم', 'Name')}
                      <FieldInput name="name" required maxLength={100} defaultValue={pipeline.name} />
                    </label>
                    <PipelineStages
                      key={JSON.stringify(pipeline.stages)}
                      original={pipeline.stages}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button variant="primary" disabled={busy}>
                        {t('حفظ المراحل', 'Save stages')}
                      </Button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              t('حذف خط المبيعات الفارغ؟', 'Delete this empty pipeline?'),
                            )
                          )
                            void act('/crm/pipelines/' + pipeline.id, undefined, 'DELETE').catch(
                              () => {},
                            );
                        }}
                      >
                        {t('حذف الخط الفارغ', 'Delete empty pipeline')}
                      </button>
                    </div>
                  </form>
                </details>
              ))}
            </section>
            {canManage && (
              <form
                className="card stack"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  try {
                    await act('/crm/pipelines', {
                      name: form.get('name'),
                      stages: form.getAll('stage').map((value) => String(value).trim()),
                    });
                  } catch {
                    // The action banner displays the error.
                  }
                }}
              >
                <h2>{t('خط مبيعات جديد', 'New pipeline')}</h2>
                <label className="field">
                  {t('الاسم', 'Name')}
                  <FieldInput name="name" maxLength={100} required />
                </label>
                <PipelineStages />
                <Button variant="primary" disabled={busy}>
                  {t('إنشاء خط مبيعات', 'Create pipeline')}
                </Button>
              </form>
            )}
          </>
        )}
        {tab === 'config' && (
          <>
            <div className="form-actions">
              {canManage && <Button  onClick={() => setTab('pipeline-settings')}>
                {t('إعداد خطوط المبيعات', 'Configure pipelines')}
              </Button>}
              <Link className="btn" href="/dashboard/automations">
                {t('إدارة الأتمتة', 'Manage automations')}
              </Link>
              <Link className="btn" href="/dashboard/crm/lists">
                {t('قوائم العملاء', 'Contact lists')}
              </Link>
            </div>
            <nav className="workbench-tabs" aria-label={t('إعدادات العملاء','CRM settings')}>{[['fields',t('الحقول','Fields'),'list'],['segments',t('الشرائح','Segments'),'filter'],['automation',t('الأتمتة والتقييم','Automation & scoring'),'bolt'],['duplicates',t('السجلات المكررة','Duplicates'),'copy']].map(([key,label,icon])=><button type="button" key={key} aria-pressed={configTab===key} onClick={()=>setConfigTab(key)}><NavIcon name={icon}/>{label}</button>)}</nav>
            <div hidden={configTab!=='automation'} className="stack">{canManage && (
              <>
                <details className={product.group}>
                  <summary><NavIcon name="star"/>{t('تقييم العملاء', 'Customer scoring')}</summary>
                  <CrmScoring />
                </details>
                <details className={product.group}>
                  <summary>{t('الشرائح الذكية', 'Smart segments')}</summary>
                  <CrmSegments />
                </details>
                <details className={product.group}>
                  <summary>{t('أتمتة CRM', 'CRM automation')}</summary>
                  <CrmAutomation />
                </details>
              </>
            )}
            </div><section hidden={configTab!=='fields'} className="card">
                <div className="workbench-toolbar"><h2><NavIcon name="list"/>{t('الحقول المخصصة', 'Custom fields')}</h2>{canManage&&<Button type="button" variant="primary" onClick={()=>setFieldOpen(true)}><NavIcon name="plus"/>{t('إضافة حقل','Add field')}</Button>}</div>
                {fields.data.map((x) => (
                  <p className="muted" key={x.id}>
                    {x.label} ·{' '}
                    {(
                      {
                        text: t('نص', 'Text'),
                        number: t('رقم', 'Number'),
                        date: t('تاريخ', 'Date'),
                        boolean: t('نعم / لا', 'Yes / no'),
                      } as Record<string, string>
                    )[x.type] || x.type}{' '}
                    · {x.key}
                  </p>
                ))}
              </section>
              <div hidden={configTab!=='segments'} className="stack"><section className="card">
                <h2><NavIcon name="filter"/>{t('الشرائح المحفوظة', 'Saved segments')}</h2>
                {segments.data.map((x) => (
                  <div className="step" key={x.id}>
                    <button
                      onClick={() => {
                        applySearch(x.filters.q || '');
                        setChannelId(x.filters.channelId || '');
                        setListId(x.filters.listId || '');
                        setSequenceId(x.filters.sequenceId || '');
                        setSequenceStatus(x.filters.sequenceStatus || '');
                        setConsentStatus(x.filters.consentStatus || '');
                        setStage(x.filters.lifecycle || '');
                        setTag(x.filters.tag || '');
                        setArchiveFilter(x.filters.archived || 'active');
                        setTab('contacts');
                        setPage(1);
                      }}
                    >
                      {x.name} ↗
                    </button>
                    <Button
                      variant="danger"
                      onClick={() =>
                        confirm(t('حذف الشريحة؟', 'Delete segment?')) &&
                        act('/crm/segments/' + x.id, undefined, 'DELETE').catch(() => {})
                      }
                    >
                      {t('حذف', 'Delete')}
                    </Button>
                  </div>
                ))}
              </section>
            {canManage&&<Dialog open={fieldOpen} onClose={()=>setFieldOpen(false)} title={t('إضافة حقل مخصص','Add custom field')}>{fieldOpen&&<CustomFieldForm onSave={async body=>{await act('/crm/fields',body);setFieldOpen(false);}}/>}</Dialog>}
            <section className="card stack">
              <h2>{t('مراجعة شروط الشريحة', 'Review segment conditions')}</h2>
              <p>
                {contacts.data.total}{' '}
                {t(
                  'عميل مطابق حاليًا — تُحفظ الشروط لا قائمة ثابتة من العملاء',
                  'contacts match now — saves conditions, not a fixed contact list',
                )}
              </p>
              <div className="form-grid">
                <label>
                  {t('البحث', 'Search')}
                  <input
                    value={q}
                    onChange={(e) => {
                      applySearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </label>
                <label>
                  {t('المرحلة', 'Lifecycle')}
                  <FieldSelect
                    value={stage}
                    onChange={(e) => {
                      setStage(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">{t('كل المراحل', 'All stages')}</option>
                    {['lead', 'qualified', 'customer', 'inactive'].map((x) => (
                      <option key={x} value={x}>
                        {statusLabel(x, t)}
                      </option>
                    ))}
                  </FieldSelect>
                </label>
                <label>
                  {t('الوسم', 'Tag')}
                  <input
                    value={tag}
                    onChange={(e) => {
                      setTag(e.target.value);
                      setPage(1);
                    }}
                  />
                </label>
                <label>
                  {t('حالة الملفات', 'Profile status')}
                  <FieldSelect
                    value={archiveFilter}
                    onChange={(e) => {
                      setArchiveFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    {['active', 'archived', 'all'].map((x) => (
                      <option key={x} value={x}>
                        {x === 'all' ? t('الكل', 'All') : statusLabel(x, t)}
                      </option>
                    ))}
                  </FieldSelect>
                </label>
              </div>
            </section>
            <SimpleForm
              title={t('احفظ التصفية الحالية كشريحة', 'Save current filters as a segment')}
              fields={[['name', t('اسم الشريحة', 'Segment name')]]}
              onSave={(b) =>
                act('/crm/segments', { name: b.name, filters: Object.fromEntries(filter) })
              }
            />
            </div><section hidden={configTab!=='duplicates'} className="card">
              <div className="workbench-toolbar"><h2><NavIcon name="copy"/>{t('السجلات المكررة','Duplicate records')}</h2>{canManage&&<Button type="button"  onClick={()=>setDuplicateOpen(true)}><NavIcon name="copy"/>{t('مراجعة ودمج','Review and merge')}</Button>}</div>
              {duplicates.data.map((x) => (
                <p className="muted" key={x.kind + x.value}>
                  {x.kind}: {x.value} · {x.count}
                </p>
              ))}
              {!duplicates.data.length && (
                <p className="muted">
                  {t('لا توجد عناوين بريد مكررة.', 'No duplicate email addresses.')}
                </p>
              )}
            </section>
          </>
        )}

      </div>
    </main>
  );
}
function SimpleForm({
  title,
  fields,
  options = {},
  help = {},
  onSave,
}: {
  title: string;
  fields: string[][];
  options?: Record<string, string[][]>;
  help?: Record<string, string>;
  onSave: (body: Record<string, string>) => Promise<unknown>;
}) {
  const { t } = useLocale();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        setBusy(true);
        setError('');
        try {
          await onSave(Object.fromEntries(new FormData(form)) as Record<string, string>);
          form.reset();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{title}</h2>
      <div className="form-grid">
        {fields.map(([key, label]) => (
          <label className="field" key={key}>
            {label}
            {options[key] ? (
              <FieldSelect required name={key}>
                {options[key].map(([value, title]) => (
                  <option key={value} value={value}>
                    {title}
                  </option>
                ))}
              </FieldSelect>
            ) : (
              <input required name={key} />
            )}
            {help[key] && <small>{help[key]}</small>}
          </label>
        ))}
      </div>
      {error && <p className="notice error">{error}</p>}
      <button disabled={busy} className="btn mt-4">
        {t('حفظ', 'Save')}
      </button>
    </form>
  );
}

function CustomFieldForm({
  onSave,
}: {
  onSave: (body: Record<string, string>) => Promise<unknown>;
}) {
  const { t } = useLocale();
  const [label, setLabel] = useState(''),
    [key, setKey] = useState(''),
    [type, setType] = useState('text'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const generated =
    'field_' +
    Array.from(label.trim())
      .map((c) => c.codePointAt(0)!.toString(16))
      .join('')
      .slice(0, 32);
  const fieldKey = key || generated;
  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await onSave({ label, key: fieldKey, type });
          setLabel('');
          setKey('');
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t('إضافة حقل مخصص', 'Add custom field')}</h2>
      <label>
        {t('العنوان', 'Label')}
        <FieldInput required maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        {t('نوع البيانات', 'Data type')}
        <FieldSelect value={type} onChange={(e) => setType(e.target.value)}>
          {[
            ['text', t('نص', 'Text')],
            ['number', t('رقم', 'Number')],
            ['date', t('تاريخ', 'Date')],
            ['boolean', t('نعم / لا', 'Yes / no')],
          ].map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </FieldSelect>
      </label>
      <p>
        {t('معاينة', 'Preview')}: {label || t('عنوان الحقل', 'Field label')} —{' '}
        {type === 'boolean'
          ? t('نعم / لا', 'Yes / no')
          : type === 'number'
            ? '123'
            : type === 'date'
              ? '2026-10-24'
              : t('قيمة نصية', 'Text value')}
      </p>
      <details>
        <DisclosureSummary>
          {t('متقدم: مفتاح التكامل', 'Advanced: integration key')}
        </DisclosureSummary>
        <FieldInput
          aria-label={t('مفتاح الحقل', 'Field key')}
          dir="ltr"
          pattern="[a-z][a-z0-9_]{0,40}"
          maxLength={41}
          placeholder={generated}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <code dir="ltr">{fieldKey}</code>
      </details>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <Button variant="primary" disabled={busy}>
        {busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ الحقل', 'Save field')}
      </Button>
    </form>
  );
}
