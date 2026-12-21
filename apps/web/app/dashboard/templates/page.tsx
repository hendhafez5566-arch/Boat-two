'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../lib/api';
import { templateBody, templateSendBlockLabel, templateVariables, WhatsAppTemplate } from '../../../lib/whatsapp-templates';

type Channel = { id: string; name: string; type: string; settings: { wabaId?: string } };

const labels: Record<string, string> = {
  in_appeal: 'قيد الاستئناف', limit_exceeded: 'تجاوز حد Meta', unknown: 'حالة غير معروفة من Meta',
  draft: 'مسودة', pending: 'قيد المراجعة', approved: 'معتمد', rejected: 'مرفوض', paused: 'موقوف مؤقتًا', disabled: 'معطّل',
};

export default function Templates() {
  const [items, setItems] = useState<WhatsAppTemplate[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [manager, setManager] = useState(false);
  const [category, setCategory] = useState('UTILITY');
  const [body, setBody] = useState('');
  const [examples, setExamples] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const variables = templateVariables(body);
  const connected = channels.filter((channel) => channel.type === 'whatsapp' && channel.settings.wabaId);
  const load = useCallback(async () => {
    const [templates, available, workspace] = await Promise.all([
      api<WhatsAppTemplate[]>('/whatsapp/templates'), api<Channel[]>('/channels'), api<{ role: string }>('/workspace'),
    ]);
    setItems(templates);
    setChannels(available);
    setManager(workspace.role === 'owner' || workspace.role === 'admin');
  }, []);
  useEffect(() => { void load().catch((failure: Error) => setError(failure.message)); }, [load]);

  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); await load(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'تعذّر تنفيذ الإجراء.'); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Object.fromEntries(new FormData(event.currentTarget));
    void act(async () => {
      await api('/whatsapp/templates', { method: 'POST', body: JSON.stringify({ ...value, body,
        examples: Object.fromEntries(variables.map((key) => [key, examples[key] ?? ''])) }) });
      setBody('');
      setExamples({});
    });
  }

  return <main dir="rtl" className="mx-auto max-w-4xl space-y-5 p-4">
    <h1 className="text-xl font-semibold">قوالب واتساب</h1>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {manager && !connected.length && <p>أضف معرّف حساب واتساب للأعمال لقناة واتساب موجودة أو عند إضافة قناة جديدة. <Link href="/dashboard/channels" className="underline">القنوات</Link></p>}
    {manager && !!connected.length && <form className="grid gap-3 rounded border p-3 sm:grid-cols-2" onSubmit={submit}>
      <label>القناة <select name="channelId" className="block w-full rounded border p-2">
        {connected.map((channel) => <option value={channel.id} key={channel.id}>{channel.name}</option>)}
      </select></label>
      <label>اسم القالب <input name="name" dir="ltr" pattern="[a-z0-9_]+" maxLength={512} required className="block w-full rounded border p-2" /></label>
      <label>رمز اللغة <input name="language" dir="ltr" defaultValue="ar" required className="block w-full rounded border p-2" /></label>
      <label>الفئة <select name="category" value={category} onChange={(event) => setCategory(event.target.value)} className="block w-full rounded border p-2">
        <option value="UTILITY">خدمي</option><option value="MARKETING">تسويقي</option><option value="AUTHENTICATION">مصادقة</option>
      </select></label>
      {category === 'AUTHENTICATION' ? <p>تستخدم Meta نص رمز التحقق وزر نسخ الرمز.</p> : <>
      <label className="sm:col-span-2">النص <textarea value={body} onChange={(event) => setBody(event.target.value)}
        placeholder="مرحبًا {{1}}" required maxLength={1024} className="block w-full rounded border p-2" /></label>
      {variables.map((key) => <label key={key}>مثال للمتغيّر {key}
        <input required className="block w-full rounded border p-2" value={examples[key] ?? ''} onChange={(event) =>
          setExamples({ ...examples, [key]: event.target.value })} />
      </label>)}
      {body && <p className="whitespace-pre-wrap rounded bg-slate-50 p-2 sm:col-span-2">
        {body.replace(/{{([a-z_0-9]+)}}/g, (literal, key: string) => examples[key] || literal)}
      </p>}
      </>}
      <button disabled={busy} className="w-fit rounded bg-blue-700 px-3 py-2 text-white">إنشاء وإرسال للمراجعة</button>
    </form>}
    {!items.length && <p>لا توجد قوالب في مساحة العمل.</p>}
    <ul className="space-y-2">{items.map((item) => <li key={item.id} className="space-y-2 rounded border p-3">
      <div className="flex flex-wrap gap-3">
        <strong dir="ltr">{item.name} · {item.language}</strong><span>{item.channel_name}</span>
        <span className="rounded bg-slate-100 px-2">{labels[item.status] ?? item.status}</span>
      </div>
      <p className="whitespace-pre-wrap">{templateBody(item)}</p>
      {item.status === 'unknown' && item.provider_status && <p dir="ltr">{item.provider_status}</p>}
      {item.send_block_reason && <p className="text-amber-800">{templateSendBlockLabel(item.send_block_reason)}</p>}
      {item.rejected_reason && <p className="break-words text-red-700">{item.rejected_reason}</p>}
      {manager && <div className="flex gap-3">
        {(item.status === 'draft' || item.status === 'rejected') && <button disabled={busy} className="underline"
          onClick={() => void act(() => api('/whatsapp/templates/' + item.id + '/submit', { method: 'POST' }))}>إعادة التقديم</button>}
        <button disabled={busy} className="underline"
          onClick={() => void act(() => api('/whatsapp/templates/' + item.id + '/sync', { method: 'POST' }))}>مزامنة مع Meta</button>
      </div>}
    </li>)}</ul>
  </main>;
}
