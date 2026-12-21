'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';

type Usage = {
  replies: number;
  limit: number;
  plan: string;
  canEditQuota: boolean;
  rejections: { day: string; reason: string }[];
  tokens: { used: number; perReply: number; monthly: number; blocked: boolean };
  daily: { daily: number; conversation: number; dailyMax: number; conversationMax: number; replies: number; pending: number };
};

const rejectionLabels: Record<string, string> = {
  reply_quota_exhausted: 'نفد رصيد الردود أو تم بلوغ سقف الردود اليومي.',
  per_reply_tokens: 'تجاوز الطلب سقف توكنز الرد الواحد.',
  monthly_tokens: 'ميزانية التوكنز المتاحة لم تكفِ للطلب.',
  monthly_budget_blocked: 'توقفت الردود بسبب نفاد ميزانية التوكنز الشهرية.',
  monthly_overshoot_blocked: 'توقفت الردود بسبب تجاوز الميزانية السابقة.',
};

const inp = 'w-full rounded border p-2 text-sm';

export default function AiPage() {
  const [s, setS] = useState<any>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [quotaDraft, setQuotaDraft] = useState<{ daily: string; conversation: string } | null>(null);
  const [quotaMessage, setQuotaMessage] = useState('');
  const [savingQuota, setSavingQuota] = useState(false);
  const [status, setStatus] = useState<{ llmConfigured: boolean; embeddingsConfigured: boolean; platformUsageAdmin: boolean } | null>(null);
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/ai/settings').then(setS).catch((e) => setMsg(e.message));
    api<Usage>('/ai/usage').then(setUsage).catch(() => {});
    api<NonNullable<typeof status>>('/ai/status').then(setStatus).catch(() => {});
  }, []);

  const set = (patch: any) => setS((x: any) => ({ ...x, ...patch }));

  async function save() {
    setMsg('');
    try {
      const body = {
        enabled: s.enabled,
        auto_reply: s.auto_reply,
        business_name: s.business_name,
        instructions: s.instructions,
        tone: s.tone,
        language: s.language,
        handoff_enabled: s.handoff_enabled,
        fallback_message: s.fallback_message,
        handoff_message: s.handoff_message,
        max_history: s.max_history,
        temperature: s.temperature,
      };
      setS(await api('/ai/settings', { method: 'PUT', body: JSON.stringify(body) }));
      setMsg('تم الحفظ');
    } catch (e: any) { setMsg(e.message); }
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setAnswer(null);
    try {
      setAnswer(await api('/ai/test', { method: 'POST', body: JSON.stringify({ question: q }) }));
      api<Usage>('/ai/usage').then(setUsage).catch(() => {});
    } catch (err: any) { setAnswer({ text: err.message, failed: true }); }
    setBusy(false);
  }

  async function saveQuota(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quotaDraft || savingQuota) return;
    setSavingQuota(true);
    setQuotaMessage('');
    try {
      const updated = await api<Usage>('/ai/quota', {
        method: 'PUT',
        body: JSON.stringify({ daily: Number(quotaDraft.daily), conversation: Number(quotaDraft.conversation) }),
      });
      setUsage(updated);
      setQuotaDraft(null);
      setQuotaMessage('تم حفظ السقوف اليومية');
    } catch (error) {
      setQuotaMessage(error instanceof Error ? error.message : 'تعذّر حفظ السقوف اليومية');
    } finally {
      setSavingQuota(false);
    }
  }

  if (!s) return <main className="p-6">{msg || 'جارٍ التحميل...'}</main>;

  return (
    <main dir="rtl" className="mx-auto max-w-2xl p-6">
      <h1 className="mb-4 text-2xl font-bold">الذكاء الاصطناعي</h1>
      {status?.platformUsageAdmin && <Link className="mb-4 inline-block underline" href="/dashboard/ai/usage">استهلاك الشركات وتصحيح التوكنز</Link>}
      {status && (!status.llmConfigured || !status.embeddingsConfigured) && (
        <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-800">
          الخدمة غير مكتملة على السيرفر: {!status.llmConfigured && 'مفتاح ANTHROPIC_API_KEY غير مضبوط. '}{!status.embeddingsConfigured && 'مفتاح الـ embeddings غير مضبوط.'}
        </p>
      )}
      {usage && (
        <p className="mb-4 text-sm">
          استهلاك هذا الشهر: <strong>{usage.replies}</strong> / {usage.limit === -1 ? 'غير محدود' : usage.limit} رد (الباقة: {usage.plan})
        </p>
      )}

      {usage && (
        <section className="mb-6 space-y-3 rounded border p-4">
          <h2 className="font-semibold">الاستهلاك اليومي بتوقيت UTC</h2>
          <p aria-live="polite">ردود اليوم: <strong>{usage.daily.replies}</strong> / {usage.daily.daily} · حتى {usage.daily.dailyMax} حسب الباقة · قيد التنفيذ: {usage.daily.pending}</p>
          <p>توكنز الشهر <strong>{usage.tokens.used.toLocaleString()}</strong> / {usage.tokens.monthly.toLocaleString()}</p>
          <p className="text-sm">سقف الرد الواحد {usage.tokens.perReply.toLocaleString()} توكن</p>
          {usage.tokens.blocked && <p role="status">توقفت الردود بسبب نفاد ميزانية التوكنز الشهرية.</p>}
          {!!usage.rejections.length && <details className="text-sm">
            <summary className="cursor-pointer">أسباب رفض الردود في آخر ٣٠ يومًا</summary>
            <ul className="mt-2 space-y-1">{usage.rejections.map((entry) => (
              <li key={entry.day + ':' + entry.reason}><time dateTime={entry.day}>{entry.day}</time> · {rejectionLabels[entry.reason] ?? entry.reason}</li>
            ))}</ul>
          </details>}
          <p className="text-sm">ردود المحادثة الواحدة حتى {usage.daily.conversationMax} يوميًا · الحد الحالي {usage.daily.conversation}</p>
          {usage.canEditQuota && (
            <form onSubmit={saveQuota} className="space-y-2">
              <label className="block">سقف الشركة (أقصى حد {usage.daily.dailyMax})
                <input required className={inp} type="number" min={1} max={usage.daily.dailyMax}
                  value={quotaDraft?.daily ?? usage.daily.daily}
                  onChange={(e) => setQuotaDraft({ daily: e.target.value, conversation: quotaDraft?.conversation ?? String(usage.daily.conversation) })} />
              </label>
              <label className="block">سقف المحادثة (أقصى حد {usage.daily.conversationMax})
                <input required className={inp} type="number" min={1} max={Math.min(usage.daily.conversationMax, Number(quotaDraft?.daily ?? usage.daily.daily))}
                  value={quotaDraft?.conversation ?? usage.daily.conversation}
                  onChange={(e) => setQuotaDraft({ daily: quotaDraft?.daily ?? String(usage.daily.daily), conversation: e.target.value })} />
              </label>
              <button className="rounded border px-3 py-1" disabled={!quotaDraft || savingQuota}>حفظ السقوف اليومية</button>
              {quotaMessage && <p role="status">{quotaMessage}</p>}
            </form>
          )}
        </section>
      )}

      <section className="mb-6 space-y-3 rounded border p-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> تفعيل الذكاء الاصطناعي</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.auto_reply} onChange={(e) => set({ auto_reply: e.target.checked })} /> رد تلقائي لأي رسالة لا يلتقطها سيناريو</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.handoff_enabled} onChange={(e) => set({ handoff_enabled: e.target.checked })} /> السماح للمساعد بتحويل المحادثة لموظف</label>
        <input className={inp} placeholder="اسم النشاط" value={s.business_name ?? ''} onChange={(e) => set({ business_name: e.target.value || null })} />
        <textarea className={inp} rows={4} placeholder="تعليمات خاصة بنشاطك (اختياري): أسلوب الرد، ما لا يجب قوله، عروض…" value={s.instructions ?? ''} onChange={(e) => set({ instructions: e.target.value || null })} />
        <div className="flex gap-2">
          <select className={inp} value={s.tone} onChange={(e) => set({ tone: e.target.value })}>
            <option value="friendly">ودود</option><option value="professional">رسمي</option><option value="concise">مختصر</option>
          </select>
          <select className={inp} value={s.language} onChange={(e) => set({ language: e.target.value })}>
            <option value="auto">لغة العميل تلقائياً</option><option value="ar">العربية دائماً</option><option value="en">الإنجليزية دائماً</option>
          </select>
        </div>
        <textarea className={inp} rows={2} value={s.fallback_message} onChange={(e) => set({ fallback_message: e.target.value })} />
        <p className="-mt-2 text-xs text-gray-400">رسالة الاعتذار عند تعذّر الرد (نفاد الرصيد أو عطل مؤقت).</p>
        <textarea className={inp} rows={2} value={s.handoff_message} onChange={(e) => set({ handoff_message: e.target.value })} />
        <p className="-mt-2 text-xs text-gray-400">رسالة التحويل لموظف.</p>
        <div className="flex items-center gap-3">
          <button onClick={save} className="rounded bg-black px-4 py-2 text-white">حفظ</button>
          <span className="text-sm text-gray-600">{msg}</span>
        </div>
      </section>

      <section className="rounded border p-4">
        <h2 className="mb-2 font-semibold">جرّب المساعد</h2>
        <form onSubmit={ask} className="flex gap-2">
          <input className={inp} value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب سؤال عميل…" required />
          <button disabled={busy} className="rounded bg-blue-600 px-4 text-white">{busy ? '…' : 'اسأل'}</button>
        </form>
        {answer && (
          <div className="mt-3 rounded bg-gray-50 p-3 text-sm">
            <div className="whitespace-pre-wrap">{answer.text}</div>
            {answer.handoff && <div className="mt-2 text-xs text-orange-600">⚠️ المساعد طلب التحويل لموظف</div>}
            {answer.failed && <div className="mt-2 text-xs text-red-600">تعذّر الرد{answer.reason ? ` (${answer.reason})` : ''}</div>}
            {answer.sources?.length > 0 && <div className="mt-2 text-xs text-gray-500">المصادر: {answer.sources.map((x: any) => x.title).join('، ')}</div>}
          </div>
        )}
        <p className="mt-2 text-xs text-gray-400">كل تجربة تُحسب من رصيد الردود.</p>
      </section>
    </main>
  );
}
