import './globals.css';
import type { ReactNode } from 'react';
import { TenantProvider } from '@/context/tenant-context';
import { TopNav } from '@/components/top-nav';

export const metadata = {
  title: 'CoreAi — Governed Billing Operations',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" className="dark bg-black text-white antialiased">
      <body className="min-h-screen flex flex-col bg-black text-neutral-200">
        <TenantProvider>
          <TopNav />
          <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 flex flex-col">
            {children}
          </main>
        </TenantProvider>
      </body>
    </html>
  );
}
