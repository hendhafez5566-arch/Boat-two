'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { API, api } from '../../lib/api';

type Invitation = { email: string; workspaceName: string; role: 'admin' | 'agent'; expiresAt: string };

export default function AcceptInvitation() {
  const [token, setToken] = useState('');
  const initialToken = useRef<string>();
  const [invite, setInvite] = useState<Invitation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const value = initialToken.current ?? new URLSearchParams(window.location.search).get('token') ?? '';
    initialToken.current = value;
    if (!/^[a-f0-9]{64}$/.test(value)) { setError('الدعوة غير صالحة أو منتهية.'); return; }
    setToken(value);
    window.history.replaceState(null, '', window.location.pathname);
    void fetch(API + '/auth/invitation/' + value, { cache: 'no-store', referrerPolicy: 'no-referrer' })
      .then(async (response) => {
        if (!response.ok) throw new Error('الدعوة غير صالحة أو منتهية.');
        setInvite(await response.json());
      }).catch(() => setError('تعذّر فتح الدعوة. تأكد من صلاحية الرابط وحاول مرة أخرى.'));
  }, []);
  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !invite) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      await api('/auth/accept-invitation', { method: 'POST', body: JSON.stringify({ ...values, token }) });
      window.location.replace('/dashboard');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر قبول الدعوة.');
      setBusy(false);
    }
  }
  return <main className="mx-auto max-w-md space-y-3 p-5" dir="rtl">
    <h1 className="text-xl font-semibold">الانضمام إلى الفريق</h1>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!invite && !error && <p>جارٍ التحقق من الدعوة…</p>}
    {invite && <form onSubmit={accept} className="space-y-3">
      <p>{invite.workspaceName} · {invite.role === 'admin' ? 'مدير' : 'موظف'} · <span dir="ltr">{invite.email}</span></p>
      <p>تنتهي الدعوة {new Date(invite.expiresAt).toLocaleString('ar-EG')}</p>
      <label className="block">الاسم <input name="fullName" autoComplete="name" required maxLength={120} className="block w-full rounded border p-2" /></label>
      <label className="block">كلمة المرور <input name="password" type="password" required minLength={8} maxLength={128} className="block w-full rounded border p-2" /></label>
      <p className="text-sm">لو البريد مرتبط بحساب موجود، استخدم كلمة مرور الحساب الحالية.</p>
      <button disabled={busy} className="rounded border px-3 py-2">قبول الدعوة</button>
    </form>}
  </main>;
}
