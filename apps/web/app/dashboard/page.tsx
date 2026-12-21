'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

type Workspace = {
  tenant: { name: string };
  role: string;
  plan: { plan_name: string; status: string; trial_ends_at: string | null; limits: Record<string, number> };
  catalogue: Record<string, { ar: string }>;
  usage: Record<string, number>;
};

export default function Dashboard() {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Workspace>('/workspace').then(setWs).catch((e) => setError(e.message));
  }, []);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  if (error) return <main className="p-6 text-red-600">{error}</main>;
  if (!ws) return <main className="p-6">جارٍ التحميل...</main>;

  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="mb-2 text-2xl font-bold">{ws.tenant.name}</h1>
      <p>دورك: {ws.role}</p>
      <p>
        الخطة: {ws.plan.plan_name} ({ws.plan.status})
        {ws.plan.trial_ends_at && ` — التجربة تنتهي ${new Date(ws.plan.trial_ends_at).toLocaleDateString('ar-EG')}`}
      </p>
      <dl className="my-3 grid gap-2 rounded border p-3">
        {Object.entries(ws.catalogue).filter(([key]) => ws.usage[key] !== undefined && ws.plan.limits[key] !== undefined)
          .map(([key, label]) => {
            const maximum = ws.plan.limits[key];
            const used = ws.usage[key];
            const over = maximum !== -1 && used > maximum;
            return <div className={`flex justify-between ${over ? 'text-red-700' : ''}`} key={key}>
              <dt>{label.ar}</dt><dd>{used.toLocaleString('ar-EG')} / {maximum === -1 ? 'غير محدود' : maximum.toLocaleString('ar-EG')}
                {over && <span> · {ws.plan.plan_name}</span>}</dd>
            </div>;
          })}
      </dl>
      <a href="/dashboard/templates" className="mt-2 block underline">قوالب واتساب</a>
      <a href="/pricing" className="mt-2 block underline">الباقات والأسعار</a>
      <a href="/dashboard/inbox" className="mt-4 block font-semibold underline">صندوق الوارد</a>
      <a href="/dashboard/team" className="mt-2 block underline">الفريق</a>
      <a href="/dashboard/channels" className="mt-2 block underline">إدارة القنوات</a>
      <a href="/dashboard/flows" className="mt-2 block underline">السيناريوهات (Flows)</a>
      <a href="/dashboard/ai" className="mt-2 block underline">الذكاء الاصطناعي</a>
      <a href="/dashboard/knowledge" className="mt-2 block underline">قاعدة المعرفة</a>
      <button onClick={logout} className="mt-4 rounded border px-3 py-1">تسجيل خروج</button>
    </main>
  );
}
