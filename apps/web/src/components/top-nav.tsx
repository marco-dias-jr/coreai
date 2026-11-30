'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTenant } from '@/context/tenant-context';

export function TopNav() {
  const pathname = usePathname();
  const {
    tenants,
    selectedTenant,
    setSelectedTenantId,
    pendingApprovalsCount,
    isLoadingTenants,
  } = useTenant();

  const navLinks = [
    { href: '/', label: 'Console Chat' },
    { href: '/traces', label: 'Trace Explorer' },
    {
      href: '/approvals',
      label: 'Aprovações (HITL)',
      badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
    },
  ];

  return (
    <header className="sticky top-0 z-50 bg-neutral-950/95 backdrop-blur-sm border-b border-neutral-800 text-neutral-100">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Marca (Sem o C de CoreAi) */}
          <div className="flex items-center space-x-8">
            <Link href="/" className="flex items-center group">
              <div className="flex flex-col">
                <span className="font-semibold tracking-tight text-white text-base leading-none group-hover:text-neutral-300 transition-colors">
                  CoreAi
                </span>
                <span className="text-[10px] text-neutral-400 uppercase tracking-widest font-mono mt-0.5">
                  Governed Billing Operations
                </span>
              </div>
            </Link>

            {/* Links de Navegação */}
            <nav className="hidden md:flex space-x-1">
              {navLinks.map((link) => {
                const isActive =
                  pathname === link.href || (link.href !== '/' && pathname.startsWith(link.href));
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`relative px-3 py-1.5 rounded-sm text-sm font-medium transition-colors flex items-center space-x-2 border ${
                      isActive
                        ? 'bg-neutral-800 text-white border-neutral-700'
                        : 'border-transparent text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900'
                    }`}
                  >
                    <span>{link.label}</span>
                    {link.badge !== undefined && (
                      <span className="inline-flex items-center justify-center px-1.5 py-0.2 text-[10px] font-mono font-semibold leading-none text-white bg-neutral-700 border border-neutral-600 rounded-sm">
                        {link.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Seletor de Tenant */}
          <div className="flex items-center space-x-4">
            {isLoadingTenants ? (
              <span className="text-xs text-neutral-500 font-mono">Carregando tenants...</span>
            ) : (
              <div className="flex items-center space-x-3">
                <div className="flex flex-col items-end">
                  <label htmlFor="tenant-select" className="text-[10px] font-mono text-neutral-400 uppercase tracking-wider">
                    Tenant Ativo
                  </label>
                  <select
                    id="tenant-select"
                    value={selectedTenant?.id || ''}
                    onChange={(e) => setSelectedTenantId(e.target.value)}
                    className="bg-neutral-900 border border-neutral-700 text-neutral-200 text-xs rounded-sm px-2.5 py-1 focus:outline-none focus:border-neutral-400 font-medium cursor-pointer"
                  >
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Barra de Políticas do Tenant Selecionado */}
        {selectedTenant && (
          <div className="py-2 border-t border-neutral-800 flex flex-wrap items-center justify-between text-[11px] font-mono text-neutral-400">
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-1.5">
                <span className="text-neutral-400">Teto Tarefa:</span>
                <span className="text-neutral-200 font-medium">
                  ${selectedTenant.perTaskBudgetUsd.toFixed(3)} USD
                </span>
              </div>
              <div className="flex items-center space-x-1.5">
                <span className="text-neutral-400">Auto-Aprovação:</span>
                <span className="text-neutral-200 font-medium">
                  R$ {selectedTenant.autoApproveLimitBrl.toFixed(2)}
                </span>
              </div>
              <div className="hidden lg:flex items-center space-x-1.5">
                <span className="text-neutral-400">Tools Permitidas:</span>
                <div className="flex space-x-1">
                  {selectedTenant.allowedTools.map((tool) => (
                    <span
                      key={tool}
                      className="px-1.5 py-0.5 rounded-sm bg-neutral-900 border border-neutral-800 text-neutral-300 text-[10px]"
                    >
                      {tool}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <div className="text-neutral-400 text-[10px]">
              Tenant ID: <span className="text-neutral-300">{selectedTenant.id}</span>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
