import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Geist, Geist_Mono, IBM_Plex_Sans_Arabic } from 'next/font/google';
import { I18nProvider } from '@/i18n/react';
import { directionOf } from '@/i18n/registry';
import { pageMetadata, requestLanguage } from '@/i18n/server';
import { themeBootScript } from '@/theme/theme';
import './tokens.css';
import './globals.css';
import './interface.css';
import './preferences.css';

/** Graphite & Olive (DESIGN.md §4): IBM Plex Sans Arabic for Arabic, Geist for English, Geist Mono for standalone figures. Two weights. */
const plexArabic = IBM_Plex_Sans_Arabic({ subsets: ['arabic', 'latin'], weight: ['400', '500'], display: 'swap', variable: '--font-plex-arabic' });
const geist = Geist({ subsets: ['latin'], display: 'swap', variable: '--font-geist' });
const geistMono = Geist_Mono({ subsets: ['latin'], display: 'swap', variable: '--font-geist-mono' });

export async function generateMetadata(): Promise<Metadata> {
  return { ...(await pageMetadata('meta.siteTitle', 'meta.siteDescription')), icons: { icon: '/icon.svg' } };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [{ media: '(prefers-color-scheme: dark)', color: '#08090b' }, { color: '#f9fafb' }],
};

/**
 * Language comes from the `locale` cookie on every request, so the server renders the chosen language with no flash.
 * Theme is set by an inline <head> script before the first paint (data-theme on <html>), hence suppressHydrationWarning.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const language = await requestLanguage();
  return (
    <html lang={language} dir={directionOf(language)} className={`${plexArabic.variable} ${geist.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      {/* Browser extensions can inject body attributes before hydration. */}
      <body suppressHydrationWarning>
        <I18nProvider language={language}>{children}</I18nProvider>
      </body>
    </html>
  );
}
