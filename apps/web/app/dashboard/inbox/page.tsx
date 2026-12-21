'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TemplateComposer from './template-composer';
import MessageBubble from '../../../components/inbox/MessageBubble';
import { api } from '../../../lib/api';
import { useRealtime } from '../../../lib/realtime';

type Tab = 'active' | 'mine' | 'unassigned' | 'unread' | 'bot' | 'closed';
const TABS: [Tab, string, string][] = [
  ['active', 'الكل', 'active'], ['mine', 'لي', 'mine'], ['unassigned', 'غير معيّنة', 'unassigned'],
  ['unread', 'غير مقروءة', 'unread'], ['bot', 'عند البوت', 'bot'], ['closed', 'مغلقة', 'closed'],
];
const TAB_QUERY: Record<Tab, string> = {
  active: 'status=active', mine: 'status=active&assignee=me', unassigned: 'status=active&assignee=unassigned',
  unread: 'status=active&unread=true', bot: 'status=active&handledBy=bot', closed: 'status=closed',
};
const CH: Record<string, string> = { web: '🌐', whatsapp: '🟢', facebook: '🔵', instagram: '🟣' };
const preview = (c: any) => (c ? c.reply?.title ?? c.text ?? (c.media ? `[${c.media.kind}]` : c.location ? '📍' : '') : '');

export default function Inbox() {
  const [tab, setTab] = useState<Tab>('active');
  const [q, setQ] = useState('');
  const [channelId, setChannelId] = useState('');
  const [items, setItems] = useState<any[]>([]);
  const [counts, setCounts] = useState<any>({});
  const [selId, setSelId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [msgs, setMsgs] = useState<any[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [team, setTeam] = useState<any[]>([]);
  const [channels, setChannels] = useState<any[]>([]);
  const [canned, setCanned] = useState<any[]>([]);
  const [me, setMe] = useState<string>('');
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(false);
  const [attach, setAttach] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deadLetters, setDeadLetters] = useState<{
    id: string; channel_type: string; external_id: string; content: { text?: string } | null; failed_at: string; error: string;
  }[]>([]);
  const [contactBusy, setContactBusy] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<{ text: string; error: boolean }>();
  const [deadLetterError, setDeadLetterError] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>('granted');

  const selRef = useRef<string | null>(null);
  const msgsRef = useRef<any[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  selRef.current = selId;
  msgsRef.current = msgs;

  const names = useMemo(() => Object.fromEntries(team.map((m) => [m.user_id, m.full_name || m.email])), [team]);
  const nameOf = useCallback((id?: string) => (id ? names[id] ?? 'موظف' : 'النظام'), [names]);
  const myAvailability = team.find((m) => m.user_id === me)?.available ?? true;

  const loadDeadLetters = useCallback(async () => {
    try {
      const result = await api<{ items: typeof deadLetters }>('/inbox/dead-letters');
      setDeadLetters(result.items);
      setDeadLetterError(false);
    } catch {
      setDeadLetterError(true);
    }
  }, []);
  useEffect(() => {
    void loadDeadLetters();
    const interval = window.setInterval(loadDeadLetters, 30_000);
    return () => window.clearInterval(interval);
  }, [loadDeadLetters]);

  const loadList = useCallback(async () => {
    const qs = `${TAB_QUERY[tab]}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}${channelId ? `&channelId=${channelId}` : ''}`;
    try { setItems((await api<any>(`/conversations?${qs}`)).items); } catch (e: any) { setError(e.message); }
  }, [tab, q, channelId]);
  const loadCounts = useCallback(() => api('/conversations/counts').then(setCounts).catch(() => {}), []);

  useEffect(() => {
    api<any>('/auth/me').then((r) => setMe(r.user.id)).catch(() => {});
    api<any>('/team').then((r) => setTeam(r.members)).catch(() => {});
    api<any[]>('/channels').then(setChannels).catch(() => {});
    api<any[]>('/canned-replies').then(setCanned).catch(() => {});
    if (typeof Notification !== 'undefined') setNotifPerm(Notification.permission);
  }, []);

  useEffect(() => { const t = setTimeout(loadList, q ? 300 : 0); return () => clearTimeout(t); }, [loadList, q]);
  useEffect(() => { loadCounts(); }, [loadCounts]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [msgs.length, selId]);

  const open = useCallback(async (id: string) => {
    setSelId(id); setError(''); setText(''); setAttach(null); setInternal(false);
    try {
      const [d, m] = await Promise.all([api<any>(`/conversations/${id}`), api<any>(`/conversations/${id}/messages?limit=50`)]);
      setDetail(d); setMsgs(m.items); setHasMore(m.hasMore);
      if (d.unread_count > 0) api(`/conversations/${id}/read`, { method: 'POST' }).catch(() => {});
    } catch (e: any) { setError(e.message); }
  }, []);

  const loadOlder = async () => {
    if (!selId || !msgs.length) return;
    const m = await api<any>(`/conversations/${selId}/messages?beforeSeq=${msgs[0].seq}&limit=50`);
    setMsgs((cur) => [...m.items, ...cur]); setHasMore(m.hasMore);
  };

  // تحديثات لحظية
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const refreshSoon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { loadList(); loadCounts(); }, 400);
  }, [loadList, loadCounts]);

  useRealtime(async (e) => {
    const cur = selRef.current;
    if (e.type === 'message') {
      const m = e.message;
      if (e.conversationId === cur) {
        setMsgs((list) => (list.some((x) => x.id === m.id) ? list : [...list, { ...m, sender_type: m.senderType, sender_user_id: m.senderUserId, is_internal: m.isInternal, created_at: m.createdAt }]));
        if (m.resendOf) setMsgs((list) => list.map((x) => x.id === m.resendOf ? { ...x, has_resend: true } : x.id === m.id ? { ...x, resend_of: m.resendOf } : x));
        if (m.direction === 'in') api(`/conversations/${cur}/read`, { method: 'POST' }).catch(() => {});
      }
      if (m.direction === 'in' && (document.hidden || e.conversationId !== cur) && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification('رسالة جديدة', { body: preview(m.content) || 'رسالة جديدة', tag: e.conversationId });
      }
      refreshSoon();
    } else if (e.type === 'message_status') {
      if (e.conversationId === cur) setMsgs((list) => list.map((x) => (x.id === e.messageId ? { ...x, status: e.status, error: e.error ?? null, delivery_uncertain: e.deliveryUncertain ?? false, dispatch_exhausted: e.dispatchExhausted ?? false } : x)));
    } else if (e.type === 'conversation') {
      refreshSoon();
      if (e.conversationId === cur) {
        api<any>(`/conversations/${cur}`).then(setDetail).catch(() => {});
        const last = msgsRef.current.reduce((n, x) => Math.max(n, Number(x.seq) || 0), 0);
        api<any>(`/conversations/${cur}/messages?afterSeq=${last}`).then((r) => setMsgs((list) => [...list, ...r.items.filter((x: any) => !list.some((y) => y.id === x.id))])).catch(() => {});
      }
    }
  });

  const act = async (path: string, method = 'POST', body?: any) => {
    setError('');
    try { await api(path, { method, body: body ? JSON.stringify(body) : undefined }); } catch (e: any) { setError(e.message); }
    refreshSoon();
    if (selId) api<any>(`/conversations/${selId}`).then(setDetail).catch(() => {});
  };

  async function upload(file: File) {
    setError('');
    const f = new FormData(); f.append('file', file);
    try { setAttach(await api<any>('/uploads', { method: 'POST', body: f })); } catch (e: any) { setError(e.message); }
  }

  const outboundDraft = useRef<{ payload: string; key: string } | null>(null);

  const resendKeys = useRef(new Map<string, string>());
  const resending = useRef(new Set<string>());
  async function resend(messageId: string) {
    if (!selId || resending.current.has(messageId)) return;
    const original = msgsRef.current.find((item) => item.id === messageId);
    if (!window.confirm(original?.delivery_uncertain
      ? 'التسليم غير مؤكد. إعادة الإرسال ممكن توصل نفس الرسالة للعميل مرتين. تأكيد؟'
      : 'استُنفدت المحاولات. هل تريد إعادة الإرسال؟')) return;
    const key = resendKeys.current.get(messageId) ?? window.crypto.randomUUID();
    resendKeys.current.set(messageId, key);
    resending.current.add(messageId);
    setError('');
    try {
      await api(`/conversations/${selId}/messages/${messageId}/resend`, {
        method: 'POST', body: JSON.stringify({ key, confirmed: true }),
      });
      resendKeys.current.delete(messageId);
      setMsgs((list) => list.map((item) => item.id === messageId ? { ...item, has_resend: true } : item));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّرت إعادة الإرسال.');
    } finally {
      resending.current.delete(messageId);
    }
  }

  async function send() {
    if (!selId || busy) return;
    const t = text.trim();
    if (!t && !attach) return;
    setBusy(true); setError('');
    try {
      if (internal) await api(`/conversations/${selId}/notes`, { method: 'POST', body: JSON.stringify({ text: t }) });
      else {
        const body = JSON.stringify(attach
          ? { media: { kind: attach.kind, url: attach.url, filename: attach.filename, ...(t ? { caption: t } : {}) } }
          : { text: t });
        const payload = selId + ':' + body;
        if (outboundDraft.current?.payload !== payload) {
          outboundDraft.current = { payload, key: window.crypto.randomUUID() };
        }
        await api(`/conversations/${selId}/messages`, {
          method: 'POST', body, headers: { 'Idempotency-Key': outboundDraft.current.key },
        });
        outboundDraft.current = null;
      }
      setText(''); setAttach(null);
    } catch (e: any) { setError(e.details?.message ?? e.message); }
    setBusy(false);
  }

  const windowExpired = detail?.channel_type === 'whatsapp' && (!detail.whatsapp_window_expires_at || new Date(detail.whatsapp_window_expires_at) <= new Date());
  const suggestions = text.startsWith('/') && !internal
    ? canned.filter((c) => c.shortcut.startsWith(text.slice(1).toLowerCase()) || c.title.includes(text.slice(1))).slice(0, 6)
    : [];
  const fill = (c: any) => setText(c.content.replace(/\{\{\s*(contact\.)?name\s*\}\}/g, detail?.contact_name ?? ''));
  const title = (c: any) => c.contact_name || c.contact_phone || 'زائر';

  async function createContact(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (contactBusy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const phone = String(data.get('phone') ?? '').trim();
    setContactBusy(true);
    setContactFeedback(undefined);
    try {
      await api('/contacts', { method: 'POST', body: JSON.stringify({ name: data.get('name'), phone: phone || undefined }) });
      form.reset();
      setContactFeedback({ text: 'تم حفظ جهة الاتصال.', error: false });
    } catch (failure) {
      setContactFeedback({ text: failure instanceof Error ? failure.message : 'تعذّر حفظ جهة الاتصال.', error: true });
    } finally {
      setContactBusy(false);
    }
  }

  return (
    <div dir="rtl" className="flex h-screen flex-col bg-gray-100 text-sm">
      <header className="flex items-center gap-3 border-b bg-white px-3 py-2">
        <a href="/dashboard" className="underline">← الرئيسية</a>
        <strong className="flex-1">صندوق الوارد</strong>
        {notifPerm === 'default' && <button onClick={() => Notification.requestPermission().then(setNotifPerm)} className="rounded border px-2 py-1 text-xs">🔔 تفعيل الإشعارات</button>}
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={myAvailability} onChange={(e) => { api('/team/me/availability', { method: 'PATCH', body: JSON.stringify({ available: e.target.checked }) }).then(() => setTeam((t) => t.map((m) => (m.user_id === me ? { ...m, available: e.target.checked } : m)))); }} /> متاح
        </label>
        <a href="/dashboard/inbox/settings" className="text-xs underline">الإعدادات</a>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* ---------- القائمة ---------- */}
        <aside className={`${selId ? 'hidden md:flex' : 'flex'} w-full flex-col border-l bg-white md:w-80`}>
          <details className="border-b p-3">
            <summary className="cursor-pointer">إضافة جهة اتصال</summary>
            <form className="mt-2 grid gap-2" onSubmit={(event) => void createContact(event)}>
              <label>الاسم <input name="name" maxLength={120} required className="block w-full rounded border p-1" /></label>
              <label>الهاتف <input name="phone" type="tel" maxLength={40} className="block w-full rounded border p-1" /></label>
              <button disabled={contactBusy} className="w-fit rounded border px-2 py-1">حفظ جهة الاتصال</button>
              {contactFeedback && <p role={contactFeedback.error ? 'alert' : 'status'}>{contactFeedback.text}</p>}
            </form>
          </details>
          {(deadLetters.length > 0 || deadLetterError) && <details className="border-b p-3 text-xs text-amber-900">
            <summary className="cursor-pointer font-semibold">رسائل واردة تعذّرت معالجتها ({deadLetters.length})</summary>
            {deadLetterError && <p role="alert">تعذّر تحميل قائمة الرسائل المتوقفة.</p>}
            <ul className="max-h-56 space-y-2 overflow-auto">
              {deadLetters.map((job) => <li key={job.id} className="break-words border-t pt-2">
                <p>{job.content?.text || job.external_id}</p>
                <p>{job.channel_type} · {new Date(job.failed_at).toLocaleString('ar-EG')}</p>
                <p>{job.error}</p>
              </li>)}
            </ul>
          </details>}
          <div className="space-y-2 border-b p-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث بالاسم أو الرقم أو نص الرسالة…" className="w-full rounded border p-1.5" />
            <select value={channelId} onChange={(e) => setChannelId(e.target.value)} className="w-full rounded border p-1.5">
              <option value="">كل القنوات</option>
              {channels.map((c) => <option key={c.id} value={c.id}>{CH[c.type]} {c.name}</option>)}
            </select>
            <div className="flex flex-wrap gap-1">
              {TABS.map(([k, label, ck]) => (
                <button key={k} onClick={() => setTab(k)} className={`rounded-full px-2 py-0.5 text-xs ${tab === k ? 'bg-black text-white' : 'border'}`}>
                  {label}{counts[ck] ? ` (${counts[ck]})` : ''}
                </button>
              ))}
            </div>
          </div>
          <ul className="flex-1 overflow-y-auto">
            {items.map((c) => (
              <li key={c.id} onClick={() => open(c.id)} className={`cursor-pointer border-b px-3 py-2 hover:bg-gray-50 ${selId === c.id ? 'bg-blue-50' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <strong className="truncate">{CH[c.channel_type]} {title(c)}</strong>
                  <span className="shrink-0 text-xs text-gray-400">{new Date(c.last_message_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-gray-500">{preview(c.last_message)}</span>
                  {c.unread_count > 0 && <span className="rounded-full bg-red-500 px-1.5 text-xs text-white">{c.unread_count}</span>}
                </div>
                <div className="mt-0.5 text-[11px] text-gray-400">{c.handled_by === 'bot' ? '🤖 بوت' : '🧑 موظف'}{c.assignee_name ? ` · ${c.assignee_name}` : ' · غير معيّنة'}</div>
              </li>
            ))}
            {!items.length && <li className="p-4 text-center text-gray-400">لا توجد محادثات</li>}
          </ul>
        </aside>

        {/* ---------- الخيط ---------- */}
        <section className={`${selId ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
          {!detail || !selId ? (
            <div className="m-auto text-gray-400">اختر محادثة</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b bg-white px-3 py-2">
                <button onClick={() => { setSelId(null); setDetail(null); }} className="md:hidden">→</button>
                <strong className="flex-1">{CH[detail.channel_type]} {detail.contact_name || detail.contact_phone || 'زائر'}</strong>
                <select value={detail.assigned_to ?? ''} onChange={(e) => act(`/conversations/${selId}`, 'PATCH', { assignedTo: e.target.value || null })} className="rounded border p-1">
                  <option value="">غير معيّنة</option>
                  {team.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}{m.available ? '' : ' (غير متاح)'}</option>)}
                </select>
                <button onClick={() => act(`/conversations/${selId}/auto-assign`)} className="rounded border px-2 py-1 text-xs">توزيع تلقائي</button>
                {detail.handled_by === 'bot'
                  ? <button onClick={() => act(`/conversations/${selId}/takeover`)} className="rounded bg-blue-600 px-2 py-1 text-xs text-white">استلام من البوت</button>
                  : <button onClick={() => act(`/conversations/${selId}/release`)} className="rounded border px-2 py-1 text-xs">إعادة للبوت</button>}
                {detail.status === 'closed'
                  ? <button onClick={() => act(`/conversations/${selId}`, 'PATCH', { status: 'open' })} className="rounded border px-2 py-1 text-xs">إعادة فتح</button>
                  : <button onClick={() => act(`/conversations/${selId}`, 'PATCH', { status: 'closed' })} className="rounded border px-2 py-1 text-xs">إغلاق</button>}
              </div>

              <div className="flex-1 overflow-y-auto p-3">
                {hasMore && <button onClick={loadOlder} className="mx-auto mb-2 block rounded border bg-white px-3 py-1 text-xs">تحميل رسائل أقدم</button>}
                {msgs.map((m) => <div key={m.id}>
                  <MessageBubble m={m} conversationId={selId} name={nameOf} />
                  {m.resend_of && <p className="text-xs text-slate-600">أعاد الإرسال {m.sender_name || nameOf(m.sender_user_id)}</p>}
                  {(m.delivery_uncertain || m.dispatch_exhausted) && <div className="flex flex-wrap items-center gap-2 text-xs text-amber-800">
                    <span>{m.delivery_uncertain ? 'التسليم غير مؤكد · Delivery uncertain' : 'استُنفدت محاولات الإرسال'}</span>
                    {m.has_resend ? <span>تمت إعادة الإرسال</span> : <button type="button" className="underline" onClick={() => void resend(m.id)}>إعادة الإرسال</button>}
                  </div>}
                  {m.error && <p className="text-xs text-red-700">{m.error}</p>}
                </div>)}
                <div ref={bottom} />
              </div>

              <div className="border-t bg-white p-2">
                {error && <p className="mb-1 text-xs text-red-600">{error}</p>}
                {windowExpired && !internal && (
                  <TemplateComposer channelId={detail.channel_id} conversationId={selId} />
                )}
                {detail.handled_by === 'bot' && <p className="mb-1 text-xs text-gray-500">🤖 البوت يتولى هذه المحادثة. إرسالك لرد سيستلمها تلقائياً.</p>}
                {suggestions.length > 0 && (
                  <ul className="mb-1 rounded border bg-white shadow">
                    {suggestions.map((s) => <li key={s.id} onClick={() => fill(s)} className="cursor-pointer px-2 py-1 hover:bg-gray-100"><strong>/{s.shortcut}</strong> — {s.title}</li>)}
                  </ul>
                )}
                {attach && <div className="mb-1 flex items-center gap-2 rounded bg-gray-100 px-2 py-1 text-xs">📎 {attach.filename}<button onClick={() => setAttach(null)} className="text-red-600">×</button></div>}
                <div className={`flex items-end gap-2 rounded ${internal ? 'bg-yellow-50' : ''}`}>
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                    rows={2}
                    disabled={!internal && !!windowExpired}
                    placeholder={internal ? 'اكتب ملاحظة داخلية (لا يراها العميل)…' : 'اكتب ردّاً… (اكتب / للردود الجاهزة)'}
                    className="flex-1 rounded border p-2"
                  />
                  <div className="flex flex-col gap-1">
                    <label className="cursor-pointer rounded border px-2 py-1 text-center text-xs">📎<input type="file" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} disabled={internal} /></label>
                    <button onClick={() => setInternal(!internal)} className={`rounded border px-2 py-1 text-xs ${internal ? 'bg-yellow-200' : ''}`}>🔒</button>
                    <button onClick={send} disabled={busy || (!internal && windowExpired)} className="rounded bg-blue-600 px-3 py-1 text-white">{busy ? '…' : 'إرسال'}</button>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        {/* ---------- تفاصيل العميل ---------- */}
        {detail && selId && (
          <aside className="hidden w-72 overflow-y-auto border-r bg-white p-3 lg:block">
            <h3 className="mb-2 font-semibold">بيانات العميل</h3>
            <dl className="space-y-1 text-xs">
              <div><dt className="text-gray-400">الاسم</dt><dd>{detail.contact_name || '—'}</dd></div>
              <div><dt className="text-gray-400">الهاتف</dt><dd dir="ltr" className="text-right">{detail.contact_phone || '—'}</dd></div>
              <div><dt className="text-gray-400">الإيميل</dt><dd>{detail.contact_email || '—'}</dd></div>
              <div><dt className="text-gray-400">القناة</dt><dd>{CH[detail.channel_type]} {detail.channel_name}</dd></div>
              <div><dt className="text-gray-400">عميل منذ</dt><dd>{new Date(detail.contact_since).toLocaleDateString('ar-EG')}</dd></div>
              <div><dt className="text-gray-400">المتولّي</dt><dd>{detail.handled_by === 'bot' ? `🤖 البوت${detail.flow_waiting ? ' (ينتظر ردّ العميل)' : ''}` : '🧑 موظف'}</dd></div>
              {detail.whatsapp_window_expires_at && (
                <div><dt className="text-gray-400">نافذة واتساب</dt><dd>{windowExpired ? 'انتهت' : `حتى ${new Date(detail.whatsapp_window_expires_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`}</dd></div>
              )}
            </dl>
            {Object.keys(detail.contact_attributes ?? {}).length > 0 && (
              <>
                <h4 className="mb-1 mt-3 font-semibold">بيانات مخصصة</h4>
                <dl className="space-y-1 text-xs">
                  {Object.entries(detail.contact_attributes).map(([k, v]) => <div key={k}><dt className="text-gray-400">{k}</dt><dd className="break-words">{String(v)}</dd></div>)}
                </dl>
              </>
            )}
            <div className="mt-3 text-xs">
              <span className="text-gray-400">الحالة: </span>
              <select value={detail.status} onChange={(e) => act(`/conversations/${selId}`, 'PATCH', { status: e.target.value })} className="rounded border p-1">
                <option value="open">مفتوحة</option><option value="pending">معلّقة</option><option value="closed">مغلقة</option>
              </select>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
