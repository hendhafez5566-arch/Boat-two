'use client';
import { statusTone } from '../product/status';
import { OrderWorkflowProgress, OrderWorkflowSettings, WorkflowWorkspace } from './OrderWorkflow';
import { QuoteDetails } from '../inbox/InboxQuoteDialog';
import { FieldInput, FieldSelect, LoadingState, SearchInput, Button, Dialog } from '../product/ProductUI';
import { useEffect, useRef, useState } from 'react';
import { NavIcon } from '../product/NavIcon';
import { useTransientNotice } from '../product/useTransientNotice';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, apiBlob } from '../../lib/api';
import { useData } from '../business/useData';
import { useLocale } from '../product/locale';
import { productPrice } from '../../lib/product-money';
import CheckoutSelection, { checkoutSelection } from './CheckoutSelection';
import ContactPicker from './ContactPicker';
import styles from './commerce-orders.module.css';
import type { CatalogProduct } from './ProductCatalog';

type Snapshot = {
  name: string; kind: string; currency: string; totalCents: string | null;
  package: { name: string } | null; quantity: number; documents: string[];
  quantityUnit?: 'item' | 'room' | 'person' | 'package';
  customerName?: string | null;
  travelers?: number | null;
  options?: { name: string; priceCents: string | number }[];
  questions?: { id: string; label: string }[];
  answers?: { id: string; value: string }[];
  unitCents?: string | null;
  subtotalCents?: string | null;
  discountCents?: string | null;
  taxCents?: string | null;
};
type Origin = { conversationId: string; channelId: string };
type Order = { origin?: Origin | null; id: string; contact_id: string; contact_name: string; created_at: string; status: string; assigned_to?: string | null; assignee_name?: string | null; snapshot: Snapshot };

function OrderDocuments({ order }: { order: Order }) {
  const { t } = useLocale();
  const path = '/commerce/orders/' + order.id + '/documents';
  const files = useData<{ slot: number; filename: string }[]>(path, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  useTransientNotice(uploadNotice,()=>setUploadNotice(''));
  const closed = ['completed', 'cancelled'].includes(order.status);
  return <section className="stack">
    {files.error && <p role="alert">{files.error}</p>}
    {uploadNotice && <p role="status">{uploadNotice}</p>}
    {!closed && <p className="muted">{t('PDF أو JPG أو PNG، حتى 2 ميجابايت لكل ملف.', 'PDF, JPG or PNG, up to 2 MB per file.')}</p>}
    {error && <p role="alert">{error}</p>}
    {order.snapshot.documents.map((name, slot) => {
      const file = files.data.find((f) => f.slot === slot);
      return <div className={styles.documentRow} key={slot}><div className={styles.documentTitle}><NavIcon name="list"/><strong>{name}</strong><span data-ready={!!file}>{files.loading?t('جارٍ التحميل','Loading'):files.error?t('تعذر التحقق','Unverified'):file?t('تم الرفع','Uploaded'):t('غير مرفق','Not attached')}</span></div>
        {closed ? null : <label className={styles.fileLabel}>{file?t('استبدال الملف','Replace file'):t('رفع ملف','Upload file')}
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy} onChange={async (e) => {
            const input = e.currentTarget;
            const picked = input.files?.[0];
            if (!picked) return;
            setUploadNotice('');
            if (picked.size > 2 * 1024 * 1024) {
              input.value = '';
              setError(t('حجم الملف يتجاوز 2 ميجابايت.', 'The file exceeds 2 MB.'));
              return;
            }
            setBusy(true);
            setError('');
            try {
              const payload = new FormData();
              payload.append('file', picked);
              await api(path + '/' + slot, { method: 'POST', body: payload });
              setUploadNotice(t('تم رفع المستند.', 'Document uploaded.'));
              await files.reload();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              input.value = '';
              setBusy(false);
            }
          }}/>
        </label>}
        {file && <Button  onClick={async () => {
          setError('');
          try {
            const blob = await apiBlob(path + '/' + slot);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = file.filename;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (e) { setError((e as Error).message); }
        }}><NavIcon name="download"/>{t('تنزيل', 'Download')} · {file.filename}</Button>}
      </div>;
    })}
  </section>;
}

export default function CommerceOrders({ origin, orderId }: { origin?: Origin; orderId?: string }) {
  const { t } = useLocale();
  const router = useRouter();
  const [detailTab, setDetailTab] = useState<'overview'|'documents'|'tasks'|'workflow'|'activity'>('overview');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [orderQuery, setOrderQuery] = useState(orderId ?? '');
  const [orderStatus, setOrderStatus] = useState('');
  const [creating, setCreating] = useState(Boolean(origin));
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!orderId) {
      const status = params.get('status') ?? '';
      const page = Number(params.get('page'));
      const owner = params.get('ownership');
      if (['new','review','documents_required','processing','confirmed','completed','cancelled'].includes(status)) setOrderStatus(status);
      if (Number.isSafeInteger(page) && page > 1 && page <= 100_000) setPage(page);
      setOrderQuery(params.get('q')?.slice(0, 120) ?? '');
      if (params.get('view') === 'cards') setView('cards');
      if (owner === 'mine' || owner === 'unassigned') setOwnership(owner);
    }
    const focus = params.get('focus');
    if (focus === 'documents' || focus === 'tasks' || focus === 'workflow' || focus === 'activity') setDetailTab(focus);
  }, [orderId]);
  const [picked, setPicked] = useState<CatalogProduct | null>(null);
  const [preview, setPreview] = useState<Snapshot | null>(null);
  const selectionRevision = useRef(0);
  const [workflowSettings, setWorkflowSettings] = useState(false);
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const [followup, setFollowup] = useState<Order | null>(null);
  const [notice, setNotice] = useState('');
  useTransientNotice(notice,()=>setNotice(''));
  const followupRetry = useRef<{ key: string; id: string } | null>(null);
  const members = useData<{ members: { user_id: string; full_name: string }[] }>(
    (followup || assignmentId || orderId) ? '/crm/workspace/members' : null, { members: [] },
  );
  const [selectedId, setSelectedId] = useState<string | null>(orderId ?? null);
  const [view, setView] = useState<'list' | 'cards'>('list');
  const [ownership, setOwnership] = useState<'all' | 'unassigned' | 'mine'>('all');
  const identity = useData<{ user: { id: string } } | null>('/auth/me', null);
  const workspace = useData<{ role: string } | null>('/workspace', null);
  const canAssign = ['owner', 'admin'].includes(workspace.data?.role ?? '');
  const history = useData<{ status: string; created_at: string }[]>(selectedId && detailTab === 'activity' ? '/commerce/orders/' + selectedId + '/history' : null, []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const products = useData<{ rows: CatalogProduct[] }>(creating ? '/commerce/products/page?q=' + encodeURIComponent(search) : null, { rows: [] });
  const orderParams = new URLSearchParams({ page: String(page), q: orderQuery });
  if (orderStatus) orderParams.set('status', orderStatus);
  const orderPath = '/commerce/orders?' + orderParams;
  const orders = useData<Order[]>(origin && !orderQuery ? null : orderPath, []);
  const customer = useData<{ contact_name: string } | null>(origin ? '/conversations/' + origin.conversationId : null, null);
  const summary = useData<{ status: string; count: string }[]>(origin ? null : '/commerce/orders/summary', []);
  const [packageId, setPackageId] = useState('');
  async function submit(form: HTMLFormElement, save: boolean) {
    if (!picked || lock.current) return;
    const revision = selectionRevision.current;
    const data = new FormData(form);
    if(save&&!origin&&!data.get('contact')){setError(t('اختر عميلًا أولًا.','Choose a customer first.'));return;}
    const selection = checkoutSelection(picked, packageId, data);
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (save) {
        const payload = { ...selection, ...(origin ?? { contactId: data.get('contact') }) };
        const key = JSON.stringify(payload);
        if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
        const saved = await api<{ id: string }>(origin ? '/commerce/orders/from-conversation' : '/commerce/orders', {
          method: 'POST', body: JSON.stringify({ ...payload, requestId: retry.current.id }),
        });
        retry.current = null;
        setNotice(t('تم حفظ الطلب.', 'Order saved.'));
        setPicked(null);
        setCreating(false);
        setSearch('');
        setPackageId('');
        setOrderStatus('');
        setOrderQuery(saved.id);
        setSelectedId(saved.id);
        setDetailTab('overview');
        setOwnership('all');
        void summary.reload();
        setPreview(null);
        setPage(1);
      } else {
        const quote = await api<Snapshot>('/commerce/checkout/quote', {
          method: 'POST', body: JSON.stringify(selection),
        });
        if (revision === selectionRevision.current) setPreview(quote);
      }
    } catch (e) {
      if (save || revision === selectionRevision.current) setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function createFollowup(order: Order, form: HTMLFormElement) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = new FormData(form);
      const payload = {
        contactId: order.contact_id, dueAt: new Date(String(data.get('due'))).toISOString(),
        assignedTo: data.get('assignee') || null,
        title: t('متابعة الطلب', 'Follow up on order') + ': ' + order.snapshot.name + ' · ' + order.id,
      };
      const key = JSON.stringify(payload);
      if (followupRetry.current?.key !== key) followupRetry.current = { key, id: crypto.randomUUID() };
      await api('/crm/tasks', { method:'POST', body:JSON.stringify({ ...payload, requestId:followupRetry.current.id }) });
      followupRetry.current = null;
      setFollowup(null);
      setNotice(t('تم إنشاء متابعة في CRM.', 'CRM follow-up created.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function changeStatus(id: string, status: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/commerce/orders/' + id + '/status', { method: 'PATCH', body: JSON.stringify({ status }) });
      setNotice(t('تم تحديث حالة الطلب.', 'Order status updated.'));
      await orders.reload();
      void summary.reload();
      if (selectedId === id && detailTab === 'activity') await history.reload();
      await products.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function assignOrder(id: string, userId: string | null) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/commerce/orders/' + id + '/assignee', {
        method: 'PATCH', body: JSON.stringify({ userId }),
      });
      await orders.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const transitions: Record<string, string[]> = {
    new: ['review', 'confirmed', 'cancelled'],
    review: ['documents_required', 'processing', 'confirmed', 'cancelled'],
    documents_required: ['review', 'processing', 'cancelled'],
    processing: ['documents_required', 'completed', 'cancelled'],
    confirmed: ['documents_required', 'processing', 'completed', 'cancelled'],
  };
  const statusLabels: Record<string, string> = {
    new: t('جديد', 'New'), review: t('قيد المراجعة', 'In review'),
    documents_required: t('مطلوب مستندات', 'Documents required'), processing: t('قيد التنفيذ', 'In progress'),
    confirmed: t('مؤكد', 'Confirmed'),
    completed: t('مكتمل', 'Completed'), cancelled: t('ملغى', 'Cancelled'),
  };
  const amount = (snapshot: Snapshot) => snapshot.totalCents === null
    ? t('بانتظار عرض سعر', 'Quote pending') : productPrice(snapshot.totalCents, snapshot.currency);
  const matches = orders.loadedPath === orderPath && !orders.error;
  const counts = new Map(summary.data.map(({ status, count }) => [status, Number(count)]));
  const pageRows = matches ? orders.data.slice(0, 50) : [];
  const visibleRows = pageRows.filter(o => ownership === 'all' ||
    (ownership === 'unassigned' ? !o.assigned_to || !o.assignee_name : !!identity.data?.user?.id && o.assigned_to === identity.data.user.id));
  const selected = pageRows.find(o => o.id === selectedId);
  const nextAction = (o: Order) => {
    if (['completed', 'cancelled'].includes(o.status)) return t('عرض التفاصيل', 'View details');
    if (!o.assignee_name && canAssign) return t('تعيين مسؤول', 'Assign owner');
    return ({new:t('ابدأ المراجعة', 'Start review'),review:t('راجع الطلب', 'Review order'),
      documents_required:t('راجع المستندات', 'Review documents'),processing:t('تابع التنفيذ', 'Track progress'),
      confirmed:t('تابع الطلب', 'Follow up')} as Record<string,string>)[o.status] ?? t('فتح الطلب', 'Open order');
  };
  function openOrder(o: Order, action = false) {
    const focus = action && !(!o.assignee_name && canAssign) && o.status === 'documents_required' ? 'documents' :
      action && !(!o.assignee_name && canAssign) && o.status === 'processing' ? 'workflow' : 'overview';
    if (!origin) {
      const params = new URLSearchParams({ tab: 'orders', order: o.id, focus });
      if (orderStatus) params.set('status', orderStatus);
      if (orderQuery) params.set('q', orderQuery);
      if (page > 1) params.set('page', String(page));
      if (view === 'cards') params.set('view', view);
      if (ownership !== 'all') params.set('ownership', ownership);
      router.push('/dashboard/commerce?' + params);
      return;
    }
    setSelectedId(o.id);
    setOrderQuery(o.id);
    setOrderStatus('');
    setDetailTab(focus);
    setError('');
    setNotice('');
  }
  function closeOrder() {
    if (busy) return;
    if (orderId) {
      const detailParams = new URLSearchParams(window.location.search);
      const listParams = new URLSearchParams({ tab: 'orders' });
      for (const key of ['status', 'q', 'page', 'view', 'ownership']) {
        const value = detailParams.get(key);
        if (value) listParams.set(key, value);
      }
      router.push('/dashboard/commerce?' + listParams);
      return;
    }
    setSelectedId(null);
    setAssignmentId(null);
    setFollowup(null);
    setError('');
    setNotice('');
    setOrderQuery('');
  }
  function selectStatus(status: string) {
    setOrderStatus(status); setPage(1); setOrderQuery(''); setSelectedId(null); setOwnership('all');
  }
  if (selectedId) {
    const o = selected;
    const closed = !!o && ['completed','cancelled'].includes(o.status);
    const tabs = [['overview',t('نظرة عامة','Overview')],['documents',t('المستندات','Documents')],['tasks',t('المتابعة والمهام','Follow-up & tasks')],['workflow',t('سير العمل','Workflow')],['activity',t('سجل الحالة','Activity')]] as const;
    const statuses = ['new','review','documents_required','processing','confirmed','completed','cancelled'];
    const moneyLines = o ? [[t('سعر الوحدة','Unit price'),o.snapshot.unitCents],[t('المجموع الفرعي','Subtotal'),o.snapshot.subtotalCents],[t('الخصم','Discount'),o.snapshot.discountCents],[t('الضريبة','Tax'),o.snapshot.taxCents]] as const : [];
    return <section className={styles.detailPage}>
      <div className={styles.detailBreadcrumb}><Button type="button"  disabled={busy} onClick={closeOrder}>← {t('الطلبات والحجوزات','Orders and bookings')}</Button>{o && <span><bdi title={o.id}>#{o.id.slice(0,8)}</bdi></span>}</div>
      {!o ? <div className={styles.detailPanel} role={orders.error ? 'alert' : 'status'}>{orders.error || (orders.loading || !matches ? t('جارٍ تحميل الطلب…','Loading order…') : t('الطلب غير موجود أو غير متاح.','Order not found or unavailable.'))}</div> : <>
        <header className={styles.detailHero}>
          <div><div className={styles.detailEyebrow}>{t('طلب','Order')} <bdi>#{o.id.slice(0,8)}</bdi></div><h2>{o.snapshot.name}</h2><p><Link href={'/dashboard/crm?contact='+o.contact_id}>{o.contact_name}</Link> · <time dateTime={o.created_at}>{new Date(o.created_at).toLocaleString()}</time></p></div>
          <div className={styles.heroActions}><span className="product-status" data-tone={statusTone(o.status)}>{statusLabels[o.status] ?? o.status}</span>
          {!closed && transitions[o.status] && <label>{t('تحديث الحالة','Update status')}<FieldSelect value={o.status} disabled={busy} onChange={e=>{const status=e.target.value;if(status!=='cancelled'||window.confirm(t('إلغاء الطلب؟','Cancel this order?'))) void changeStatus(o.id,status);}}><option value={o.status}>{statusLabels[o.status]}</option>{transitions[o.status].map(status=><option value={status} key={status}>{statusLabels[status]}</option>)}</FieldSelect></label>}</div>
        </header>
        <div className={styles.statusStrip} aria-label={t('حالات الطلب المتاحة، وليست مراحل إلزامية','Available order statuses, not mandatory stages')}>
          {statuses.filter(status=>status!=='cancelled'||o.status==='cancelled').map(status=><span key={status} data-status={status} data-current={o.status===status} aria-current={o.status===status?'true':undefined}><NavIcon name={status==='completed'?'circleCheck':status==='cancelled'?'circleClose':status==='documents_required'?'list':status==='review'?'eye':status==='processing'?'settings':status==='confirmed'?'check':'plus'}/>{statusLabels[status]}</span>)}
        </div>
        {error && <p className="notice error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        <div className={styles.detailLayout}>
          <main className={styles.detailPanel}>
            <nav className={styles.detailTabs} aria-label={t('أقسام الطلب','Order sections')}>{tabs.map(([id,label])=><button type="button" key={id} aria-pressed={detailTab===id} onClick={()=>{setDetailTab(id);setError('');setNotice('');}}><NavIcon name={id==='overview'?'grid':id==='documents'?'list':id==='tasks'?'calendar':id==='workflow'?'flows':'stopwatch'}/>{label}{id==='documents'&&o.snapshot.documents.length>0&&<span>{o.snapshot.documents.length}</span>}</button>)}</nav>
            <div className={styles.tabContent}>
              {detailTab==='overview' && <>
                {!closed && <div className={styles.detailNext}><div><small>{t('الإجراء المقترح','Suggested next action')}</small><strong>{nextAction(o)}</strong></div>
                  {!o.assignee_name && canAssign ? <Button type="button" variant="primary" onClick={()=>setAssignmentId(o.id)}>{t('تعيين مسؤول','Assign owner')}</Button> :
                    o.status==='new' ? <Button type="button" variant="primary" disabled={busy} onClick={()=>void changeStatus(o.id,'review')}>{t('ابدأ المراجعة','Start review')}</Button> :
                    o.status==='documents_required' ? <Button type="button"  onClick={()=>setDetailTab('documents')}>{t('المستندات','Documents')}</Button> :
                    o.status==='processing' ? <Button type="button"  onClick={()=>setDetailTab('workflow')}>{t('سير العمل','Workflow')}</Button> :
                    o.status==='confirmed' ? <Button type="button"  onClick={()=>setDetailTab('tasks')}>{t('متابعة','Follow up')}</Button> : null}
                </div>}
                <h3>{t('بيانات الطلب','Order information')}</h3>
                <dl className={styles.infoGrid}>
                  <div><dt>{t('العميل','Customer')}</dt><dd>{o.contact_name}</dd></div>
                  <div><dt>{t('المسؤول','Assignee')}</dt><dd>{o.assignee_name ?? t('غير معيّن','Unassigned')}{canAssign&&!closed&&<button type="button" className={styles.textAction} onClick={()=>setAssignmentId(assignmentId===o.id?null:o.id)}>{t('تغيير','Change')}</button>}</dd></div>
                  <div><dt>{t('المنتج أو الخدمة','Product or service')}</dt><dd>{o.snapshot.name}</dd></div>
                  <div><dt>{t('الباقة','Package')}</dt><dd>{o.snapshot.package?.name ?? '—'}</dd></div>
                  <div><dt>{t('الكمية','Quantity')}</dt><dd>{o.snapshot.quantity}</dd></div>
                  {o.snapshot.customerName&&<div><dt>{t('اسم الحاجز','Booker name')}</dt><dd>{o.snapshot.customerName}</dd></div>}
                  {!!o.snapshot.travelers&&<div><dt>{t('عدد المسافرين','Travelers')}</dt><dd>{o.snapshot.travelers}</dd></div>}
                </dl>
                {canAssign&&!closed&&assignmentId===o.id&&<div className={styles.assignPanel}><label>{t('إسناد الطلب','Assign order')}<FieldSelect value={o.assignee_name?o.assigned_to??'':''} disabled={busy||members.loading} onChange={e=>void assignOrder(o.id,e.target.value||null)}><option value="">{t('غير معيّن','Unassigned')}</option>{members.data.members.map(m=><option key={m.user_id} value={m.user_id}>{m.full_name}</option>)}</FieldSelect></label>{members.error&&<p role="alert">{members.error}</p>}</div>}
                {!!o.snapshot.questions?.length&&<section><h3>{t('الإجابات','Answers')}</h3><dl className={styles.infoGrid}>{o.snapshot.questions.map(q=>{const value=o.snapshot.answers?.find(a=>a.id===q.id)?.value;return value?<div key={q.id}><dt>{q.label}</dt><dd>{value}</dd></div>:null;})}</dl></section>}
                {!!o.snapshot.options?.length&&<section><h3>{t('الإضافات','Add-ons')}</h3><ul className={styles.addons}>{o.snapshot.options.map((opt,i)=><li key={i}><span>{opt.name}</span><bdi>{productPrice(String(opt.priceCents),o.snapshot.currency)}</bdi></li>)}</ul></section>}
              </>}
              {detailTab==='documents'&&<><h3>{t('مستندات الطلب','Order documents')}</h3>{o.snapshot.documents.length?<OrderDocuments order={o}/>:<p className={styles.emptyDetail}>{t('لا توجد مستندات مطلوبة لهذا الطلب.','No documents are required for this order.')}</p>}</>}
              {detailTab==='tasks'&&<><div className={styles.heading}><h3>{t('المتابعة والمهام','Follow-up and tasks')}</h3><Link className="btn" href={'/dashboard/crm?contact='+o.contact_id}>{t('ملف العميل في CRM','Customer profile in CRM')}</Link></div>
                <p className={styles.detailHint}>{t('أنشئ مهمة متابعة مرتبطة بالعميل والطلب. تابع المهام المحفوظة في CRM.','Create a follow-up task for the customer and order. Track saved tasks in CRM.')}</p>
                <Link className="btn" href="/dashboard/crm/tasks">{t('فتح مهام CRM','Open CRM tasks')}</Link>
                <Button type="button" variant="primary" onClick={()=>setFollowup(followup?.id===o.id?null:o)}>{followup?.id===o.id?t('إلغاء','Cancel'):t('إنشاء متابعة','Create follow-up')}</Button>
                {followup?.id===o.id&&<form className={styles.followupForm} onSubmit={e=>{e.preventDefault();void createFollowup(o,e.currentTarget);}}><label>{t('موعد المتابعة','Follow-up date')}<FieldInput type="datetime-local" name="due" required/></label><label>{t('المسؤول','Assignee')}<FieldSelect name="assignee" defaultValue={o.assigned_to??''} disabled={members.loading}><option value="">{t('غير معيّن','Unassigned')}</option>{members.data.members.map(m=><option key={m.user_id} value={m.user_id}>{m.full_name}</option>)}</FieldSelect></label>{members.error&&<p role="alert">{members.error}</p>}<Button variant="primary" disabled={busy||members.loading||!!members.error}>{t('حفظ المتابعة','Save follow-up')}</Button></form>}
              </>}
              {detailTab==='workflow'&&<><h3>{t('دورة تنفيذ الطلب','Order workflow')}</h3><OrderWorkflowProgress key={o.id} id={o.id} closed={closed}/>{o.origin&&<><h3>{t('سير عمل المحادثة المرتبطة','Linked conversation workflow')}</h3><OrderWorkflowProgress key={o.origin.conversationId} id={o.origin.conversationId} source="conversation"/></>}</>}
              {detailTab==='activity'&&<><h3>{t('سجل تغييرات الحالة','Status history')}</h3>{history.loading?<LoadingState>{t('جارٍ التحميل…','Loading…')}</LoadingState>:history.error?<p role="alert">{history.error}</p>:history.loadedPath==='/commerce/orders/'+o.id+'/history'&&<ol className={styles.timeline}>{[...history.data].sort((a,b)=>+new Date(b.created_at)-+new Date(a.created_at)).map((event,i)=><li key={i}><span className={styles.timelineDot}/><div><strong>{statusLabels[event.status]??event.status}</strong><time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time></div></li>)}</ol>}</>}
            </div>
          </main>
          <aside className={styles.detailAside}>
            <section className={styles.financePanel}><h3><NavIcon name="commerce"/>{t('الملخص المالي','Financial summary')}</h3><dl>{moneyLines.map(([label,value])=>value!=null&&<div key={label}><dt>{label}</dt><dd><bdi>{productPrice(value,o.snapshot.currency)}</bdi></dd></div>)}</dl><div className={styles.totalLine}><span>{t('الإجمالي','Total')}</span><strong><bdi>{amount(o.snapshot)}</bdi></strong></div></section>
            <section className={styles.financePanel}><h3><NavIcon name="chat"/>{t('التواصل','Communication')}</h3><Link className="btn" href={'/dashboard/crm?contact='+o.contact_id}>{t('ملف العميل','Customer profile')}</Link>{o.origin&&<Link className="btn" href={'/dashboard/inbox?conversation='+o.origin.conversationId}>{t('المحادثة الأصلية','Original conversation')}</Link>}<Button type="button"  onClick={()=>setDetailTab('tasks')}>{t('متابعة في CRM','CRM follow-up')}</Button></section>
          </aside>
        </div>
      </>}
    </section>;
  }
  return <section className={styles.workspace}>
    <header className={styles.heading}>
      <h2><NavIcon name="list"/> {t('الطلبات والحجوزات', 'Orders and bookings')}</h2>
      <div className={styles.headerActions}>{!origin&&<Button  type="button" onClick={()=>setWorkflowSettings(true)}><NavIcon name="settings"/>{t('إعدادات سير العمل','Workflow settings')}</Button>}<Button variant="primary" type="button" aria-expanded={creating}
        onClick={() => setCreating(!creating)}><NavIcon name="plus"/>
        {creating ? t('إخفاء النموذج', 'Hide form') : t('طلب جديد', 'New order')}
      </Button></div>
    </header>
    <Dialog open={workflowSettings} onClose={() => setWorkflowSettings(false)} title={t('إدارة سير العمل', 'Manage workflows')} className={styles.workflowDialog}>
      {workflowSettings && <div className={styles.workflowWorkspace}><OrderWorkflowSettings/><WorkflowWorkspace/></div>}
    </Dialog>
    {!origin && <div className={styles.metrics} aria-label={t('ملخص كل الطلبات', 'All orders summary')}>
      {summary.error ? <p role="alert">{summary.error}</p> : [['', t('كل الطلبات', 'All orders')], ...Object.entries(statusLabels).filter(([status]) => ['new','review','documents_required','completed'].includes(status) || (counts.get(status) ?? 0) > 0 || orderStatus === status)].map(([status, label]) =>
        <button key={status} type="button" className={styles.metric} data-status={status || 'all'} aria-pressed={orderStatus === status}
          onClick={() => selectStatus(orderStatus === status ? '' : status)}>
          <NavIcon name={status==='completed'?'circleCheck':status==='cancelled'?'circleClose':status==='documents_required'?'list':status==='review'?'eye':status==='new'?'plus':'grid'}/><span>{label}</span><strong>{summary.loading ? '…' : (status ? counts.get(status) ?? 0 : [...counts.values()].reduce((a,b)=>a+b,0)).toLocaleString()}</strong>
        </button>,
      )}
    </div>}
    {!origin && <div className={styles.filters}>
      <label><NavIcon name="search"/> {t('بحث في الطلبات', 'Search orders')}
        <SearchInput value={orderQuery} maxLength={120} placeholder={t('العميل أو المنتج أو رقم الطلب', 'Customer, product or order ID')}
          onChange={(e) => { setOrderQuery(e.target.value); setSelectedId(null); setPage(1); }}/>
      </label>
      <label>{t('الحالة', 'Status')} <FieldSelect value={orderStatus} onChange={(e) => { setOrderStatus(e.target.value); setSelectedId(null); setPage(1); }}>
        <option value="">{t('كل الحالات', 'All statuses')}</option>
        {Object.entries(statusLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
      </FieldSelect></label>
      {(orderQuery || orderStatus) && <Button type="button" 
        onClick={() => { setOrderQuery(''); setOrderStatus(''); setOwnership('all'); setSelectedId(null); setPage(1); }}>
        {t('مسح البحث والتصفية', 'Clear search and filters')}
      </Button>}
    </div>}
    <div className={styles.createPanel} hidden={!creating}>
      <h3><NavIcon name="plus"/>{t('طلب جديد', 'New order')}</h3>
      {origin && <p>
        {t('العميل', 'Customer')} <strong>{customer.data?.contact_name ?? (customer.loading ? '…' : t('تعذر تحديد العميل', 'Customer unavailable'))}</strong>
        {' · '}<Link href={'/dashboard/inbox?conversation=' + origin.conversationId}>{t('فتح المحادثة', 'Open conversation')}</Link>
      </p>}
      {origin && customer.error && <p role="alert">{customer.error}</p>}
      <div className={styles.productPick}><label>{t('بحث بالمنتج أو SKU', 'Find product by name or SKU')}
        <FieldInput value={search} maxLength={120} onChange={(e) => setSearch(e.target.value)}/></label>
      <label>{t('المنتج', 'Product')}
        <FieldSelect value={picked?.id ?? ''} disabled={busy || products.loading}
          onChange={(e) => {
            setPicked(products.data.rows.find((p) => p.id === e.target.value) ?? null);
            setPackageId('');
            setPreview(null);
          }}>
          <option value="">{t('اختر المنتج', 'Choose product')}</option>
          {picked && !products.data.rows.some((p) => p.id === picked.id) && <option value={picked.id}>{picked.name}</option>}
          {products.data.rows.filter((p) => !p.archived).map((p) => <option value={p.id} key={p.id}>{p.name}</option>)}
        </FieldSelect>
      </label></div>
      {products.loading&&<LoadingState>{t('جارٍ تحميل المنتجات…','Loading products…')}</LoadingState>}
      {!products.loading&&!products.error&&!products.data.rows.some(p=>!p.archived)&&<p>{t('لا توجد منتجات نشطة مطابقة.','No matching active products.')}</p>}
      {picked && <form key={picked.id} className="stack" onChange={() => {
        selectionRevision.current++;
        setPreview(null);
      }}
        onSubmit={(e) => {
          e.preventDefault();
          const button = (e.nativeEvent as SubmitEvent).submitter;
          void submit(e.currentTarget, button?.getAttribute('value') === 'save');
        }}>
        {!origin&&<ContactPicker disabled={busy} onSelectionChange={()=>{selectionRevision.current++;setPreview(null);}}/>}
        <CheckoutSelection product={picked} packageId={packageId} onPackage={setPackageId}/>
        <Button  disabled={busy}><NavIcon name="eye"/>{t('معاينة السعر', 'Preview price')}</Button>
        {preview && <section className="card" role="status"><QuoteDetails quote={preview}/></section>}
        {picked.checkout?.kind === 'appointment'
          ? <p>{t('احجز عبر تبويب المواعيد.', 'Book from the Appointments tab.')}</p>
          : <Button variant="primary" value="save" disabled={busy || Boolean(origin && !customer.data)}><NavIcon name="check"/>{t('حفظ الطلب', 'Save order')}</Button>}
      </form>}
      {products.error && <p role="alert">{products.error}</p>}
    </div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {orders.loading && <LoadingState>{t('جارٍ تحميل الطلبات', 'Loading orders')}</LoadingState>}
    {orders.error && <p role="alert">{orders.error}</p>}
    {matches && orders.data.length === 0 && <p>{orderQuery || orderStatus
      ? t('لا توجد طلبات مطابقة للبحث أو الحالة.', 'No orders match this search or status.')
      : t('لا توجد طلبات بعد.', 'No orders yet.')}</p>}
    {matches && pageRows.length > 0 && <section className={styles.queue} aria-label={t('قائمة الطلبات', 'Order list')}>
      <div className={styles.queueToolbar}>
        <div className={styles.queueFilters}>
          <strong>{t('الطلبات', 'Orders')} <span className={styles.queueCount}>{visibleRows.length}</span></strong>
          <label className={styles.ownershipLabel}>{t('المسؤول في الصفحة الحالية', 'Assignee on this page')}
            <FieldSelect value={ownership} onChange={e => setOwnership(e.target.value as typeof ownership)}>
              <option value="all">{t('الكل', 'All')}</option>
              <option value="unassigned">{t('بدون مسؤول', 'Unassigned')}</option>
              <option value="mine" disabled={!identity.data?.user?.id}>{t('طلباتي', 'My orders')}</option>
            </FieldSelect>
          </label>
        </div>
        <div className={styles.viewToggle} role="group" aria-label={t('طريقة العرض', 'View mode')}>
          <button type="button" aria-pressed={view==='list'} onClick={()=>setView('list')}>{t('قائمة', 'List')}</button>
          <button type="button" aria-pressed={view==='cards'} onClick={()=>setView('cards')}>{t('بطاقات', 'Cards')}</button>
        </div>
      </div>
      {visibleRows.length === 0 ? <p className={styles.emptyQueue}>{t('لا توجد طلبات مطابقة في هذه الصفحة.', 'No matching orders on this page.')}</p> :
      <div className={styles.orderTable} data-view={view}>
        <table>
          <thead><tr>
            <th>{t('الطلب والعميل', 'Order and customer')}</th>
            <th>{t('الحالة', 'Status')}</th>
            <th>{t('الإجمالي', 'Total')}</th>
            <th>{t('المسؤول', 'Assignee')}</th>
            <th>{t('تاريخ الإنشاء', 'Created')}</th>
            <th>{t('الإجراء التالي', 'Next action')}</th>
          </tr></thead>
          <tbody>{visibleRows.map(o => <tr key={o.id}>
            <td><button className={styles.orderTitle} type="button" onClick={()=>openOrder(o)}>{o.snapshot.name}</button>
              <small>{o.contact_name} · <bdi title={o.id}>#{o.id.slice(0,8)}</bdi></small>
              <small>{o.snapshot.package?.name ?? ''}{o.snapshot.package ? ' · ' : ''}× {o.snapshot.quantity}</small>
            </td>
            <td data-label={t('الحالة', 'Status')}><span className="product-status" data-tone={statusTone(o.status)}>{statusLabels[o.status] ?? o.status}</span></td>
            <td data-label={t('الإجمالي', 'Total')}><strong className={styles.money}><bdi>{amount(o.snapshot)}</bdi></strong></td>
            <td data-label={t('المسؤول', 'Assignee')}><span className={!o.assignee_name ? styles.unassigned : undefined}>{o.assignee_name ?? t('غير معيّن', 'Unassigned')}</span></td>
            <td data-label={t('التاريخ', 'Date')}><time dateTime={o.created_at}>{new Date(o.created_at).toLocaleDateString()}</time></td>
            <td className={styles.rowActions}><Button  type="button" onClick={()=>openOrder(o,true)}>{nextAction(o)}</Button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <footer className={styles.queueFooter}>
        <span>{t('صفحة', 'Page')} {page}</span>
        <div><Button type="button"  disabled={page <= 1 || orders.loading} onClick={()=>{setPage(page-1);setSelectedId(null)}}>{t('السابق', 'Previous')}</Button>
        <Button type="button"  disabled={orders.data.length <= 50 || orders.loading} onClick={()=>{setPage(page+1);setSelectedId(null)}}>{t('التالي', 'Next')}</Button></div>
      </footer>
    </section>}
    {matches && !pageRows.length && page>1 && <Button  onClick={()=>setPage(page-1)}>{t('السابق','Previous')}</Button>}

  </section>;
}
