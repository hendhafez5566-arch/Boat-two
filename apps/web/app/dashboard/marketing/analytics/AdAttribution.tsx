'use client';

import { useData } from '../../../../components/business/useData';
import { useLocale } from '../../../../components/product/locale';
import styles from '../marketing.module.css';

type Attribution = {
  adId: string;
  conversations: number;
  contacts: number;
  orders: number;
  completed: number;
  completedValueMinor: Record<string, string>;
};

export function AdAttribution({ from, until }: { from: string; until: string }) {
  const { t, language } = useLocale();
  const path = '/commerce/social/meta-ads/attribution?' + new URLSearchParams({ from, until });
  const report = useData(path, { items: [] as Attribution[], partial: false });
  const number = new Intl.NumberFormat(language);
  return (
    <section className={styles.panel}>
      <h2>{t('المحادثات والطلبات حسب الإعلان', 'Conversations and orders by ad')}</h2>
      <p className="muted">
        {t(
          'يُنسب الطلب إلى أحدث إحالة إعلان في محادثة واتساب نفسها خلال ٧ أيام قبل إنشائه. قيمة الطلبات المكتملة تُعرض حسب العملة.',
          'Orders use the latest ad referral in the same WhatsApp conversation within seven days before creation. Completed order value is grouped by currency.',
        )}
      </p>
      {report.error ? (
        <p className="notice error" role="alert">
          {t('تعذر تحميل إسناد الإعلانات.', 'Could not load ad attribution.')}
        </p>
      ) : report.loading || report.loadedPath !== path ? (
        <p role="status">{t('جارٍ تحميل إسناد الإعلانات…', 'Loading ad attribution…')}</p>
      ) : report.data.items.length === 0 ? (
        <p className="muted">
          {t('لا توجد إحالات مسجلة في الفترة.', 'No recorded referrals in this period.')}
        </p>
      ) : (
        <>
          {report.data.partial && (
            <p className="notice">
              {t(
                'يُعرض أول ٥٠٠ إعلان. اختصر الفترة لعرض المزيد.',
                'Showing the first 500 ads. Narrow the date range to see more.',
              )}
            </p>
          )}
          <div className={styles.reportTable}>
            <table>
              <thead>
                <tr>
                  <th>{t('معرّف الإعلان', 'Ad ID')}</th>
                  <th>{t('المحادثات', 'Conversations')}</th>
                  <th>{t('جهات الاتصال', 'Contacts')}</th>
                  <th>{t('الطلبات', 'Orders')}</th>
                  <th>{t('المكتملة', 'Completed')}</th>
                  <th>{t('قيمة الطلبات المكتملة', 'Completed order value')}</th>
                </tr>
              </thead>
              <tbody>
                {report.data.items.map((item) => (
                  <tr key={item.adId}>
                    <th scope="row">
                      <bdi>{item.adId}</bdi>
                    </th>
                    <td>{number.format(item.conversations)}</td>
                    <td>{number.format(item.contacts)}</td>
                    <td>{number.format(item.orders)}</td>
                    <td>{number.format(item.completed)}</td>
                    <td>
                      {Object.keys(item.completedValueMinor).length
                        ? Object.entries(item.completedValueMinor).map(([currency, amount]) => {
                            const cents = amount.padStart(3, '0');
                            return (
                              <div key={currency}>
                                <bdi>
                                  {currency} {cents.slice(0, -2)}.{cents.slice(-2)}
                                </bdi>
                              </div>
                            );
                          })
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
