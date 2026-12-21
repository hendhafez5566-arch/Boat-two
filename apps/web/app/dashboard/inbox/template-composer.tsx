'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../lib/api';
import { templateBody, templateVariables, WhatsAppTemplate } from '../../../lib/whatsapp-templates';

export default function TemplateComposer({ channelId, conversationId }: { channelId: string; conversationId: string }) {
  const [items, setItems] = useState<WhatsAppTemplate[]>();
  const [selected, setSelected] = useState('');
  const [manager, setManager] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setItems(undefined);
    setSelected('');
    setError('');
    api<{ role: string }>('/workspace').then(({ role }) => {
      if (current) setManager(role === 'owner' || role === 'admin');
    }).catch(() => {});
    api<WhatsAppTemplate[]>('/whatsapp/templates?' + new URLSearchParams({ channelId, status: 'approved' }))
      .then((rows) => {
        if (current) setItems(rows.filter((row) => row.components.every((component) => component.type.toUpperCase() === 'BODY')));
      })
      .catch((failure: Error) => { if (current) setError(failure.message); });
    return () => { current = false; };
  }, [channelId, conversationId]);
  const template = items?.find((item) => item.id === selected);
  const body = template ? templateBody(template) : '';
  const variables = templateVariables(body);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!template || busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const parameters = variables.map((key) => ({
      type: 'text', text: String(fields.get(key) ?? ''), ...(/^\d+$/.test(key) ? {} : { parameter_name: key }),
    }));
    setBusy(true);
    setError('');
    try {
      await api('/conversations/' + conversationId + '/messages', { method: 'POST',
        body: JSON.stringify({ template: { name: template.name, language: template.language, parameters } }) });
      form.reset();
      setSelected('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر إرسال القالب.');
    } finally { setBusy(false); }
  }
  return <section className="mb-2 space-y-2 rounded border border-amber-200 bg-amber-50 p-2 text-sm">
    <p>انتهت نافذة واتساب. اختَر قالبًا معتمدًا لإرسال رسالة.</p>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!items && !error && <p>جارٍ تحميل القوالب…</p>}
    {items?.length === 0 && <p>لا توجد قوالب معتمدة لهذه القناة. {manager &&
      <Link className="underline" href="/dashboard/templates">إدارة القوالب</Link>}</p>}
    {!!items?.length && <form key={template?.id ?? 'select'} onSubmit={send} className="space-y-2">
      <label>القالب <select className="rounded border p-1" value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">اختَر قالبًا</option>{items.map((item) =>
          <option key={item.id} value={item.id}>{item.name} · {item.language}</option>)}
      </select></label>
      {template && <>
        <p className="whitespace-pre-wrap">{body}</p>
        {variables.map((key) => <label key={key} className="block">المتغير {key}
          <input name={key} maxLength={1024} required className="mx-2 rounded border p-1" /></label>)}
        <button className="rounded bg-blue-700 px-3 py-1 text-white" disabled={busy}>إرسال القالب</button>
      </>}
    </form>}
  </section>;
}
