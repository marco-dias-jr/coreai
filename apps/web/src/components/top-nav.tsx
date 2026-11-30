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
    <header className="sticky top-0 z-50 bg-black border-b border-neutral-800 text-neutral-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between h-14">
          {/* Logo & Marca */}
          <div className="flex items-center space-x-6">
            <Link href="/" className="flex flex-col">
              <span className="font-mono font-bold tracking-tight text-white text-sm leading-none">
                CoreAi
              </span>
              <span className="text-[10px] text-neutral-400 uppercase tracking-wider font-mono mt-0.5">
                GOVERNED BILLING OPERATIONS
              </span>
            </Link>

            {/* Links de Navegação */}
            <nav className="flex space-x-1">
              {navLinks.map((link) => {
                const isActive =
                  pathname === link.href || (link.href !== '/' && pathname.startsWith(link.href));
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`px-3 py-1 text-xs font-mono transition-colors flex items-center space-x-1.5 rounded-sm border ${
                      isActive
                        ? 'bg-neutral-900 border-neutral-700 text-white'
                        : 'border-transparent text-neutral-400 hover:text-white hover:bg-neutral-950'
                    }`}
                  >
                    <span>{link.label}</span>
                    {link.badge !== undefined && (
                      <span className="px-1 text-[10px] font-mono bg-white text-black font-bold rounded-sm">
                        {link.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Seletor de Tenant */}
          <div className="flex items-center space-x-3">
            {isLoadingTenants ? (
              <span className="text-xs text-neutral-400 font-mono">Carregando...</span>
            ) : tenants.length === 0 ? (
              <span className="text-xs text-amber-500 font-mono" title="Verifique se a API está rodando na porta 3001">
                API Desconectada (Porta 3001)
              </span>
            ) : (
              <div className="flex items-center space-x-2">
                <label htmlFor="tenant-select" className="text-[10px] font-mono text-neutral-400 uppercase">
                  TENANT ATIVO:
                </label>
                <select
                  id="tenant-select"
                  value={selectedTenant?.id || ''}
                  onChange={(e) => setSelectedTenantId(e.target.value)}
                  className="bg-black border border-neutral-700 text-white text-xs px-2 py-1 font-mono rounded-sm focus:outline-none focus:border-neutral-500"
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Barra de Políticas */}
        {selectedTenant && (
          <div className="py-1.5 border-t border-neutral-800 flex flex-wrap items-center justify-between text-[11px] font-mono text-neutral-400">
            <div className="flex items-center space-x-4">
              <div>
                Teto Tarefa: <span className="text-white">${selectedTenant.maxTaskBudgetUsd.toFixed(3)} USD</span>
              </div>
              <div>
                Auto-Aprovação: <span className="text-white">R$ {selectedTenant.autoApproveLimitBrl.toFixed(2)}</span>
              </div>
              <div className="hidden md:flex items-center space-x-1">
                <span>Tools:</span>
                <span className="text-neutral-300">[{selectedTenant.allowedTools.join(', ')}]</span>
              </div>
            </div>
            <div>
              ID: <span className="text-neutral-300">{selectedTenant.id}</span>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
