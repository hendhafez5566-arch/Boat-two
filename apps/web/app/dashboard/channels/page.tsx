'use client';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';

type Channel = {
  id: string;
  type: string;
  name: string;
  external_id: string;
  status: string;
  settings: { wabaId?: string };
  widgetSnippet?: string;
};

const FIELDS: Record<string, { key: string; label: string; optional?: boolean }[]> = {
  web: [],
  whatsapp: [
    { key: 'phoneNumberId', label: 'Phone Number ID' },
    { key: 'wabaId', label: 'WhatsApp Business Account ID (اختياري للقوالب)', optional: true },
    { key: 'accessToken', label: 'Access Token' },
  ],
  facebook: [
    { key: 'pageId', label: 'Page ID' },
    { key: 'pageAccessToken', label: 'Page Access Token' },
  ],
  instagram: [
    { key: 'igAccountId', label: 'Instagram Account ID' },
    { key: 'pageAccessToken', label: 'Page Access Token' },
  ],
};

export default function Channels() {
  const [items, setItems] = useState<Channel[]>([]);
  const [type, setType] = useState('web');
  const [manager, setManager] = useState(false);
  const [updatingWaba, setUpdatingWaba] = useState<string>();
  const [error, setError] = useState('');

  const load = () => api<Channel[]>('/channels').then(setItems).catch((e) => setError(e.message));

  useEffect(() => {
    load();
    void api<{ role: string }>('/workspace').then(({ role }) => setManager(role === 'owner' || role === 'admin'))
      .catch((failure: Error) => setError(failure.message));
  }, []);

  async function saveWaba(event: React.FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (updatingWaba) return;
    const wabaId = new FormData(event.currentTarget).get('wabaId');
    setUpdatingWaba(id);
    setError('');
    try {
      const updated = await api<Channel>('/channels/' + id, { method: 'PATCH', body: JSON.stringify({ wabaId }) });
      setItems((current) => current.map((item) => item.id === id ? updated : item));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر تحديث معرّف حساب واتساب.');
    } finally {
      setUpdatingWaba(undefined);
    }
  }

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    const form = e.currentTarget;
    const f = new FormData(form);
    const body: Record<string, unknown> = { type, name: f.get('name') };
    if (type !== 'web') {
      body.credentials = Object.fromEntries(FIELDS[type].filter((x) => !x.optional || f.get(x.key)).map((x) => [x.key, f.get(x.key)]));
    }
    try {
      await api('/channels', { method: 'POST', body: JSON.stringify(body) });
      form.reset();
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(id: string) {
    if (!confirm('حذف القناة؟ ستختفي محادثاتها من صندوق الوارد وتظل محفوظة.')) return;
    await api(`/channels/${id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    load();
  }

  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="mb-4 text-2xl font-bold">القنوات</h1>
      <a href="/dashboard/templates" className="mb-3 block underline">قوالب واتساب</a>
      {error && <p className="mb-3 text-red-600">{error}</p>}

      <ul className="mb-8 flex flex-col gap-3">
        {items.map((c) => (
          <li key={c.id} className="rounded border p-3">
            <div className="flex justify-between">
              <strong>{c.name} <span className="text-sm text-gray-500">({c.type})</span></strong>
              <button onClick={() => remove(c.id)} className="text-sm text-red-600">حذف</button>
            </div>
            {manager && c.type === 'whatsapp' && !c.settings.wabaId && <form className="mt-2 flex flex-wrap items-end gap-2"
              onSubmit={(event) => void saveWaba(event, c.id)}>
              <label className="text-sm">معرّف حساب واتساب للأعمال
                <input key={c.settings.wabaId} name="wabaId" defaultValue={c.settings.wabaId} required
                  inputMode="numeric" pattern="[0-9]{3,32}" dir="ltr" className="block rounded border p-1" />
              </label>
              <button disabled={!!updatingWaba} className="rounded border px-2 py-1">
                {updatingWaba === c.id ? 'جارٍ التحقق…' : 'تحقّق واحفظ'}
              </button>
            </form>}
            {c.type === 'whatsapp' && c.settings.wabaId && <p className="mt-2 text-sm">
              حساب واتساب للأعمال <bdi>{c.settings.wabaId}</bdi>
            </p>}
            {c.widgetSnippet && (
              <>
                <p className="mt-2 text-sm">الصق الكود في موقعك قبل &lt;/body&gt;:</p>
                <pre dir="ltr" className="overflow-x-auto rounded bg-gray-100 p-2 text-xs">{c.widgetSnippet}</pre>
                <p className="mt-1 text-xs">للتجربة: <code>/widget-demo.html?key={c.external_id}</code></p>
              </>
            )}
          </li>
        ))}
        {!items.length && <li className="text-gray-500">لا توجد قنوات بعد.</li>}
      </ul>

      <h2 className="mb-2 font-semibold">إضافة قناة</h2>
      <form onSubmit={create} className="flex flex-col gap-3">
        <select value={type} onChange={(e) => setType(e.target.value)} className="rounded border p-2">
          <option value="web">ويدجت الموقع</option>
          <option value="whatsapp">واتساب</option>
          <option value="facebook">فيسبوك ماسنجر</option>
          <option value="instagram">إنستجرام</option>
        </select>
        <input name="name" placeholder="اسم القناة" required className="rounded border p-2" />
        {FIELDS[type].map((x) => (
          <input key={x.key + type} name={x.key} placeholder={x.label} required={!x.optional} dir="ltr" className="rounded border p-2" />
        ))}
        <button className="rounded bg-black p-2 text-white">إضافة</button>
      </form>
    </main>
  );
}
