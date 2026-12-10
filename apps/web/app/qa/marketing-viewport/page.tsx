import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

const pages = {
  overview: '/dashboard/marketing',
  posts: '/dashboard/marketing/posts',
  comments: '/dashboard/marketing/comments',
  campaigns: '/dashboard/campaigns',
  ads: '/dashboard/marketing/ads',
  analytics: '/dashboard/marketing/analytics',
} as const;

const widths = new Set(['360', '390', '768', '1024', '1440']);

export default async function MarketingViewport({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; width?: string }>;
}) {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== 'preview') notFound();
  const { page, width } = await searchParams;
  if (!page || !Object.hasOwn(pages, page) || !width || !widths.has(width)) notFound();

  return (
    <iframe
      title={`${width} px marketing viewport`}
      src={pages[page as keyof typeof pages]}
      style={{ display: 'block', width: Number(width), height: 844, border: 0 }}
    />
  );
}
