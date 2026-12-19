'use client';

import { FormEvent, useEffect, useState } from 'react';
import { api } from '../../../../lib/api';

type TenantUsage = { tenant_id: string; name: string; input_tokens: string; output_tokens: string; replies: number };
type UsagePage = { tenants: TenantUsage[]; next: string | null };
type TokenUsage = { inputTokens: number; outputTokens: number };
type Audit = {
  id: string; actor_user_id: string; action: 'correction' | 'unblock'; large_change_confirmed: boolean; reason: string; before_usage: TokenUsage; after_usage: TokenUsage; created_at: string;
};

export default function PlatformAiUsage() {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [cursor, setCursor] = useState('');
  const [page, setPage] = useState<UsagePage | null>(null);
  const [tenant, setTenant] = useState<TenantUsage | null>(null);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [canCorrect, setCanCorrect] = useState(false);

  useEffect(() => {
    api<{ platformUsageCorrector: boolean }>('/ai/status').then((status) => setCanCorrect(status.platformUsageCorrector))
      .catch(() => setCanCorrect(false));
  }, []);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setPage(null);
    setError('');
    api<UsagePage>('/ai/platform/usage?' + new URLSearchParams({ month, ...(cursor ? { after: cursor } : {}) }))
      .then((data) => { if (current) setPage(data); })
      .catch((failure: unknown) => { if (current) setError(failure instanceof Error ? failure.message : 'تعذّر تحميل الاستهلاك'); });
    return () => { current = false; };
  }, [month, cursor, revision]);

  useEffect(() => {
    let current = true;
    setAudit([]);
    if (tenant) {
      api<Audit[]>(`/ai/platform/usage/${tenant.tenant_id}/audit?month=${month}`)
        .then((data) => { if (current) setAudit(data); })
        .catch(() => { if (current) setError('تعذّر تحميل سجل التصحيحات'); });
    }
    return () => { current = false; };
  }, [tenant, month, revision]);

  async function correct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tenant || saving) return;
    const data = new FormData(event.currentTarget);
    setError('');
    setNotice('');
    setSaving(true);
    try {
      const submit = (confirmLargeChange: boolean) => api<TokenUsage>(`/ai/platform/usage/${tenant.tenant_id}?month=${month}`, {
        method: 'PUT',
        body: JSON.stringify({
          inputTokens: Number(data.get('input')), outputTokens: Number(data.get('output')),
          previousInputTokens: Number(tenant.input_tokens), previousOutputTokens: Number(tenant.output_tokens),
          reason: String(data.get('reason')), confirmLargeChange,
        }),
      });
      let updated: TokenUsage;
      try {
        updated = await submit(false);
      } catch (failure: unknown) {
        const details = failure instanceof Error && 'details' in failure ? failure.details : null;
        if (!details || typeof details !== 'object' || !('code' in details) || details.code !== 'CONFIRM_LARGE_TOKEN_CORRECTION') throw failure;
        if (!window.confirm(`التغيير كبير. تأكيد حفظ تصحيح استهلاك ${tenant.name} لشهر ${month}؟`)) return;
        updated = await submit(true);
      }
      setTenant({ ...tenant, input_tokens: String(updated.inputTokens), output_tokens: String(updated.outputTokens) });
      setNotice('تم حفظ تصحيح الاستهلاك.');
      setRevision((value) => value + 1);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'تعذّر حفظ التصحيح');
    } finally {
      setSaving(false);
    }
  }

  async function unblock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tenant || saving) return;
    const reason = String(new FormData(event.currentTarget).get('reason')).trim();
    if (!reason || !window.confirm(`رفع حظر التوليد عن ${tenant.name} للشهر الحالي؟`)) return;
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api(`/ai/platform/usage/${tenant.tenant_id}/unblock`, { method: 'POST', body: JSON.stringify({ reason }) });
      setNotice('تم رفع حظر التوليد.');
      setRevision((value) => value + 1);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'تعذّر رفع الحظر');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4" dir="rtl">
      <h1 className="text-xl font-semibold">استهلاك الذكاء الاصطناعي للشركات</h1>
      <label className="block">الشهر بتوقيت UTC <input className="rounded border p-2" type="month" required value={month}
        disabled={saving} onChange={(event) => {
          if (event.target.value) { setMonth(event.target.value); setCursor(''); setTenant(null); setNotice(''); }
        }} /></label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {notice && <p role="status" className="text-green-700">{notice}</p>}
      {!page && !error && <p role="status">جارٍ تحميل الاستهلاك…</p>}
      {page && !page.tenants.length && <p>لا توجد شركات لعرضها.</p>}
      {!!page?.tenants.length && <div className="overflow-x-auto rounded border">
        <table className="w-full text-start text-sm">
          <thead><tr>{['الشركة', 'توكنز الإدخال', 'توكنز الإخراج', 'الردود', 'الإجراء'].map((label) =>
            <th scope="col" className="p-3 text-start" key={label}>{label}</th>)}</tr></thead>
          <tbody>{page.tenants.map((row) => <tr className="border-t" key={row.tenant_id}>
            <td className="p-3">{row.name}</td><td className="p-3">{row.input_tokens}</td>
            <td className="p-3">{row.output_tokens}</td><td className="p-3">{row.replies}</td>
            <td className="p-3"><button className="underline" disabled={saving} onClick={() => {
              setTenant(row); setError(''); setNotice('');
            }}>{canCorrect ? 'تصحيح وعرض السجل' : 'عرض السجل'}</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <div className="flex gap-3">
        {cursor && <button className="rounded border px-3 py-1" disabled={saving} onClick={() => setCursor('')}>أول صفحة</button>}
        {page?.next && <button className="rounded border px-3 py-1" disabled={saving}
          onClick={() => setCursor(page.next ?? '')}>التالي</button>}
      </div>
      {tenant && <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">{tenant.name} · {month}</h2>
        {canCorrect && <form onSubmit={correct} className="grid gap-3 sm:grid-cols-2"
          key={`${tenant.tenant_id}:${tenant.input_tokens}:${tenant.output_tokens}`}>
          <label>توكنز الإدخال <input className="block w-full rounded border p-2" name="input" type="number" min="0"
            max={100000000} defaultValue={tenant.input_tokens} required /></label>
          <label>توكنز الإخراج <input className="block w-full rounded border p-2" name="output" type="number" min="0"
            max={100000000} defaultValue={tenant.output_tokens} required /></label>
          <label className="sm:col-span-2">سبب التصحيح <input className="block w-full rounded border p-2" name="reason"
            maxLength={500} required /></label>
          <button className="w-fit rounded bg-slate-900 px-3 py-2 text-white" disabled={saving}>
            {saving ? 'جارٍ الحفظ…' : 'حفظ التصحيح'}
          </button>
        </form>}
        {canCorrect && month === new Date().toISOString().slice(0, 7) && <form onSubmit={unblock} className="space-y-2 border-t pt-3">
          <label className="block">سبب رفع الحظر للشهر الحالي
            <input className="block w-full rounded border p-2" name="reason" maxLength={500} required />
          </label>
          <button className="rounded border px-3 py-2" disabled={saving}>رفع حظر التوليد</button>
        </form>}
        <h3 className="font-semibold">سجل التصحيحات ورفع الحظر</h3>
        {audit.map((entry) => <div className="border-t py-2 text-sm" key={entry.id}>
          <p>{entry.action === 'unblock' ? 'رفع الحظر' : 'تصحيح الاستهلاك'} · {entry.reason} · {new Date(entry.created_at).toLocaleString('ar-EG')}</p>
          <p>الإدخال {entry.before_usage.inputTokens} ← {entry.after_usage.inputTokens}، الإخراج {entry.before_usage.outputTokens} ← {entry.after_usage.outputTokens}</p>
          {entry.large_change_confirmed && <p>تم تأكيد التغيير الكبير صراحةً.</p>}
          <p>منفّذ الإجراء <span dir="ltr">{entry.actor_user_id}</span></p>
        </div>)}
      </section>}
    </main>
  );
}
