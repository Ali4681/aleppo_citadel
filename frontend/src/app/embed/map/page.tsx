import type { Viewport } from 'next';
import EmbedMap from '@/components/EmbedMap';
import { pageMetadata } from '@/i18n/server';

/**
 * The 3D map alone (no console shell), for the field app's WebView: /embed/map?lang=ar|en&theme=light|dark.
 * The page itself is public (it holds no data); the map's files and API calls need the token the app sends over
 * the bridge (src/lib/map/embed-bridge.ts).
 */
export const generateMetadata = () => pageMetadata('meta.mapTitle', 'meta.mapDescription');

// The map takes the pinch gesture itself; the page must not zoom.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: 'cover' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { lang } = await searchParams;
  return <EmbedMap language={lang === 'en' || lang === 'ar' ? lang : null} />;
}
