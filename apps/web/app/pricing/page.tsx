import Link from 'next/link';

type Limits = Record<string, number>;
type Plan = {
  code: string; name: string; price_cents: number; currency: string; interval: string;
  limits: Limits; catalogue: Record<string, { ar: string; en: string }>;
};
const intervalLabels: Record<string, string> = { month: 'شهريًا', year: 'سنويًا', week: 'أسبوعيًا', day: 'يوميًا' };

async function getPlans(): Promise<Plan[]> {
  const server = process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  const response = await fetch(server + '/plans', { cache: 'no-store' });
  if (!response.ok) throw new Error('Pricing unavailable');
  return response.json();
}

export default async function PricingPage() {
  let plans: Plan[];
  try { plans = await getPlans(); }
  catch { return <main dir="rtl" className="mx-auto max-w-5xl p-5"><h1 className="text-xl font-semibold">الباقات والأسعار</h1><p role="alert">تعذّر تحميل الأسعار. حاول مرة أخرى.</p></main>; }
  const catalogue = plans[0]?.catalogue ?? {};
  const keys = Object.keys(catalogue).filter((key) => plans.some((plan) => plan.limits[key] !== undefined));
  return <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-5">
    <h1 className="text-2xl font-semibold">الباقات والأسعار</h1>
    {!plans.length && <p>لا توجد باقات متاحة حاليًا.</p>}
    {!!plans.length && <div className="overflow-auto rounded border">
      <table className="w-full text-start">
        <thead className="bg-slate-50"><tr><th className="p-3 text-start">الحد</th>{plans.map((plan) => {
          const fmt = new Intl.NumberFormat('ar-EG', { style: 'currency', currency: plan.currency });
          return <th className="p-3 text-start" key={plan.code}>
            <div>{plan.name}</div>
            <div>{fmt.format(plan.price_cents / 100)} · {intervalLabels[plan.interval] ?? plan.interval}</div>
          </th>;
        })}</tr></thead>
        <tbody>{keys.map((key) => <tr className="border-t" key={key}>
          <th scope="row" className="p-3 text-start font-normal">{catalogue[key].ar}</th>
          {plans.map((plan) => <td className="p-3" key={plan.code}>
            {plan.limits[key] === undefined ? null : plan.limits[key] === -1 ? 'غير محدود' : plan.limits[key].toLocaleString('ar-EG')}
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>}
    <Link href="/register" className="inline-block rounded bg-blue-700 px-4 py-2 text-white">إنشاء حساب</Link>
  </main>;
}
