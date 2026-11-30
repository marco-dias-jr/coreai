import './globals.css';
import type { ReactNode } from 'react';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { TenantProvider } from '@/context/tenant-context';
import { TopNav } from '@/components/top-nav';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata = {
  title: 'CoreAi — Governed Billing Operations',
  description: 'B2B Governed AI Billing Platform with strict multi-tenancy, budget guards, and HITL approvals',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" className={`dark bg-neutral-950 text-neutral-100 antialiased ${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen flex flex-col bg-neutral-950 text-neutral-100 font-sans selection:bg-neutral-800 selection:text-white">
        <TenantProvider>
          <TopNav />
          <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex flex-col">
            {children}
          </main>
        </TenantProvider>
      </body>
    </html>
  );
}
