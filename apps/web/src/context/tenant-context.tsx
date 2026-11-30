'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { Tenant, ApprovalRequest, fetchApi } from '@/lib/api';

interface TenantContextType {
  tenants: Tenant[];
  selectedTenant: Tenant | null;
  setSelectedTenantId: (id: string) => void;
  pendingApprovalsCount: number;
  refreshPendingApprovals: () => Promise<void>;
  isLoadingTenants: boolean;
  error: string | null;
}

const TenantContext = createContext<TenantContextType | undefined>(undefined);

export function TenantProvider({ children }: { children: ReactNode }) {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [selectedTenantId, setSelectedTenantIdState] = useState<string>('');
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0);
  const [isLoadingTenants, setIsLoadingTenants] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadTenants = useCallback(async () => {
    try {
      setIsLoadingTenants(true);
      setError(null);
      const res = await fetchApi<{ count: number; tenants: Tenant[] }>('/api/tenants');
      const list = res.tenants || [];
      setTenants(list);
      if (list.length > 0 && (!selectedTenantId || !list.find((t) => t.id === selectedTenantId))) {
        setSelectedTenantIdState(list[0]?.id || '');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar tenants');
    } finally {
      setIsLoadingTenants(false);
    }
  }, [selectedTenantId]);

  const refreshPendingApprovals = useCallback(async () => {
    if (!selectedTenantId) return;
    try {
      const res = await fetchApi<{ count: number; approvals: ApprovalRequest[] }>(
        '/api/approvals?status=pending',
        {},
        selectedTenantId
      );
      setPendingApprovalsCount(res.count || 0);
    } catch {
      // Ignora erro silencioso no polling/refresh
    }
  }, [selectedTenantId]);

  useEffect(() => {
    loadTenants();
  }, [loadTenants]);

  useEffect(() => {
    if (selectedTenantId) {
      refreshPendingApprovals();
    }
  }, [selectedTenantId, refreshPendingApprovals]);

  const selectedTenant = tenants.find((t) => t.id === selectedTenantId) || null;

  const setSelectedTenantId = (id: string) => {
    setSelectedTenantIdState(id);
  };

  return (
    <TenantContext.Provider
      value={{
        tenants,
        selectedTenant,
        setSelectedTenantId,
        pendingApprovalsCount,
        refreshPendingApprovals,
        isLoadingTenants,
        error,
      }}
    >
      {children}
    </TenantContext.Provider>
  );
}

export function useTenant() {
  const context = useContext(TenantContext);
  if (!context) {
    throw new Error('useTenant must be used within a TenantProvider');
  }
  return context;
}
