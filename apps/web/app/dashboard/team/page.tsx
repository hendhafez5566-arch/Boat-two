'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';

type MemberRole = 'owner' | 'admin' | 'agent';
type Team = {
  caller: string; role: MemberRole; seatLimit: number;
  members: { user_id: string; email: string; full_name: string | null; role: MemberRole; available: boolean; created_at: string }[];
  pendingInvitations: { id: string; email: string; role: MemberRole; expires_at: string }[];
};
type Audit = { id: string; actor_label: string; action: string; target_type: string; target_id: string | null; created_at: string };
const roleNames: Record<MemberRole, string> = { owner: 'مالك', admin: 'مدير', agent: 'موظف' };
const date = (value: string) => new Date(value).toLocaleString('ar-EG');

export default function TeamPage() {
  const [team, setTeam] = useState<Team>();
  const [audits, setAudits] = useState<Audit[]>([]);
  const [auditError, setAuditError] = useState(false);
  const [invite, setInvite] = useState<{ id: string; inviteUrl: string }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    const state = await api<Team>('/team');
    setTeam(state);
    if (state.role === 'agent') { setAudits([]); return; }
    try {
      setAudits((await api<{ items: Audit[] }>('/workspace/audit')).items.slice(0, 20));
      setAuditError(false);
    } catch { setAuditError(true); }
  }, []);
  useEffect(() => { void reload().catch((failure: Error) => setError(failure.message)); }, [reload]);

  async function act(work: () => Promise<unknown>) {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(true);
    try { await work(); await reload(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'تعذّر تنفيذ الإجراء'); }
    finally { setBusy(false); }
  }

  function sendInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    void act(async () => setInvite(await api('/team/invitations', { method: 'POST', body: JSON.stringify(values) })));
  }

  const seats = team ? team.members.length + team.pendingInvitations.length : 0;
  const full = team ? team.seatLimit !== -1 && seats >= team.seatLimit : false;
  return <main className="mx-auto max-w-4xl space-y-5 p-4" dir="rtl">
    <h1 className="text-xl font-semibold">الفريق</h1>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!team && !error && <p>جارٍ تحميل الفريق…</p>}
    {team && <>
      <div className="overflow-auto rounded border">
        <table className="w-full text-start text-sm">
          <thead><tr>{['الاسم والبريد', 'الدور', 'التوفر', 'الانضمام', 'الإجراء'].map((label) => <th className="p-2 text-start" key={label}>{label}</th>)}</tr></thead>
          <tbody>{team.members.map((member) => <tr key={member.user_id} className="border-t">
            <td className="p-2">{member.full_name}<div dir="ltr" className="text-start">{member.email}</div></td>
            <td>{team.role === 'owner' && member.role !== 'owner'
              ? <select aria-label={'دور ' + member.email} disabled={busy} value={member.role} onChange={(event) => {
                const role = event.target.value;
                void act(() => api('/team/members/' + member.user_id, { method: 'PATCH', body: JSON.stringify({ role }) }));
              }}><option value="admin">مدير</option><option value="agent">موظف</option></select>
              : roleNames[member.role]}</td>
            <td>{member.user_id === team.caller ? <button className="underline" disabled={busy} onClick={() => void act(() =>
              api('/team/me/availability', { method: 'PATCH', body: JSON.stringify({ available: !member.available }) }))}>
              {member.available ? 'متاح · تغيير' : 'غير متاح · تغيير'}
            </button> : member.available ? 'متاح' : 'غير متاح'}</td>
            <td>{date(member.created_at)}</td>
            <td>{member.user_id !== team.caller && member.role !== 'owner' &&
              (team.role === 'owner' || (team.role === 'admin' && member.role === 'agent')) &&
              <button className="text-red-700 underline" disabled={busy} onClick={() => {
                if (window.confirm('إزالة العضو من مساحة العمل؟')) void act(() => api('/team/members/' + member.user_id, { method: 'DELETE' }));
              }}>إزالة</button>}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {team.role !== 'agent' && <>
        <section className="space-y-3 rounded border p-3">
          <h2 className="font-semibold">الدعوات المعلقة</h2>
          <p>المقاعد المحجوزة {seats} / {team.seatLimit === -1 ? 'غير محدود' : team.seatLimit}</p>
          {full && <p>بلغت الحد الأقصى للمقاعد في خطتك.</p>}
          <form onSubmit={sendInvitation} className="flex flex-wrap items-end gap-2">
            <label>البريد الإلكتروني <input name="email" type="email" required disabled={full || busy} className="block rounded border p-2" /></label>
            <label>الدور <select name="role" disabled={full || busy} className="block rounded border p-2">
              <option value="agent">موظف</option><option value="admin">مدير</option>
            </select></label>
            <button disabled={full || busy} className="rounded border p-2 disabled:opacity-50">إنشاء دعوة</button>
          </form>
          {invite && <div className="flex flex-wrap gap-2">
            <input aria-label="رابط الدعوة" className="min-w-0 flex-1 rounded border p-2" dir="ltr" readOnly value={invite.inviteUrl} />
            <button className="underline" onClick={() => void navigator.clipboard.writeText(invite.inviteUrl)
              .then(() => setNotice('تم نسخ الرابط')).catch(() => setError('تعذّر النسخ. حدّد الرابط وانسخه يدويًا.'))}>نسخ الرابط</button>
          </div>}
          {!team.pendingInvitations.length && <p className="text-sm">لا توجد دعوات معلقة.</p>}
          <ul className="space-y-2">{team.pendingInvitations.map((row) => <li key={row.id} className="flex flex-wrap gap-3 border-t pt-2 text-sm">
            <span dir="ltr">{row.email}</span><span>{roleNames[row.role]}</span><span>{date(row.expires_at)}</span>
            <button disabled={busy} className="text-red-700 underline" onClick={() => {
              if (window.confirm('إلغاء الدعوة؟')) void act(async () => {
                await api('/team/invitations/' + row.id, { method: 'DELETE' });
                if (invite?.id === row.id) setInvite(undefined);
              });
            }}>إلغاء</button>
          </li>)}</ul>
        </section>
        <section className="space-y-2 rounded border p-3">
          <h2 className="font-semibold">سجل النشاط</h2>
          {auditError && <p role="alert">تعذّر تحميل سجل النشاط.</p>}
          {!auditError && !audits.length && <p>لا توجد أحداث بعد.</p>}
          <ul className="space-y-2 text-sm">{audits.map((row) => <li className="break-words border-t pt-2" key={row.id}>
            {row.actor_label} · {row.action} · {row.target_type} {row.target_id} · <time>{date(row.created_at)}</time>
          </li>)}</ul>
        </section>
      </>}
    </>}
  </main>;
}
