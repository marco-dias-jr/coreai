'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useTenant } from '@/context/tenant-context';
import { ApprovalRequest, fetchApi } from '@/lib/api';

export default function ApprovalsPage() {
  const { selectedTenant, refreshPendingApprovals } = useTenant();

  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [operatorName, setOperatorName] = useState('Operador Financeiro');
  const [decisionReason, setDecisionReason] = useState('');
  const [feedbackMessage, setFeedbackMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadApprovals = useCallback(async () => {
    if (!selectedTenant) return;
    try {
      setIsLoading(true);
      const res = await fetchApi<{ count: number; approvals: ApprovalRequest[] }>(
        '/api/approvals',
        {},
        selectedTenant.id
      );
      setApprovals(res.approvals || []);
    } catch {
      // Ignora erro
    } finally {
      setIsLoading(false);
    }
  }, [selectedTenant]);

  useEffect(() => {
    loadApprovals();
  }, [selectedTenant, loadApprovals]);

  const handleResolve = async (approvalId: string, decision: 'approved' | 'rejected') => {
    if (!selectedTenant || resolvingId) return;

    try {
      setResolvingId(approvalId);
      setFeedbackMessage(null);

      await fetchApi(
        `/api/approvals/${approvalId}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision,
            resolvedBy: operatorName || 'Operador',
            reason: decisionReason || undefined,
          }),
        },
        selectedTenant.id
      );

      setFeedbackMessage({
        type: 'success',
        text: `Solicitação ${approvalId.slice(0, 8)}... foi ${
          decision === 'approved' ? 'APROVADA' : 'REJEITADA'
        } com sucesso. Mutação financeira e ledger atualizados.`,
      });

      setDecisionReason('');
      await Promise.all([loadApprovals(), refreshPendingApprovals()]);
    } catch (err: unknown) {
      setFeedbackMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Falha ao resolver solicitação',
      });
    } finally {
      setResolvingId(null);
    }
  };

  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const historyApprovals = approvals.filter((a) => a.status !== 'pending');

  return (
    <div className="flex-1 flex flex-col space-y-5">
      {/* Header com Informações de Governança */}
      <div className="bg-neutral-950 border border-neutral-800 rounded-sm p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-neutral-100 flex items-center space-x-2">
            <span>Fila de Aprovações Human-in-the-Loop (HITL)</span>
            <span className="px-2 py-0.5 rounded-sm text-xs font-mono bg-neutral-900 text-neutral-200 border border-neutral-700">
              {pendingApprovals.length} pendente(s)
            </span>
          </h2>
          <p className="text-xs text-neutral-400 font-mono mt-1">
            Operações que excedem o limite de auto-aprovação de R${' '}
            {selectedTenant?.autoApproveLimitBrl.toFixed(2)} ou envolvem estornos de faturas exigem
            confirmação humana com auditoria imutável no ledger.
          </p>
        </div>

        {/* Identificação do Aprovador */}
        <div className="flex items-center space-x-2 bg-neutral-900/60 border border-neutral-800 px-3 py-1.5 rounded-sm">
          <label className="text-[11px] font-mono text-neutral-400">Aprovador:</label>
          <input
            type="text"
            value={operatorName}
            onChange={(e) => setOperatorName(e.target.value)}
            className="bg-neutral-900 border border-neutral-700 rounded-sm px-2 py-1 text-xs text-neutral-200 font-mono focus:outline-none focus:border-neutral-400"
            placeholder="Nome / ID do Aprovador"
          />
        </div>
      </div>

      {feedbackMessage && (
        <div
          className={`p-3.5 rounded-sm border font-mono text-xs ${
            feedbackMessage.type === 'success'
              ? 'bg-neutral-900 border-neutral-600 text-neutral-100'
              : 'bg-neutral-900 border-neutral-600 text-neutral-200'
          }`}
        >
          {feedbackMessage.text}
        </div>
      )}

      {/* Solicitações Pendentes */}
      <div className="bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden shadow-sm">
        <div className="p-4 bg-neutral-900/60 border-b border-neutral-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-neutral-100">
            Pendências Aguardando Decisão
          </h3>
          <button
            onClick={loadApprovals}
            disabled={isLoading}
            className="text-xs text-neutral-400 hover:text-neutral-200 font-mono"
          >
            {isLoading ? '...' : '↻ Atualizar'}
          </button>
        </div>

        <div className="p-4 space-y-3">
          {pendingApprovals.length === 0 ? (
            <div className="text-center py-10 font-mono text-xs text-neutral-400">
              Nenhuma solicitação pendente no momento. As políticas automáticas estão cobrindo todas as ações.
            </div>
          ) : (
            pendingApprovals.map((req) => (
              <div
                key={req.id}
                className="bg-neutral-900/40 border border-neutral-800 rounded-sm p-4 hover:border-neutral-700 transition-all"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center space-x-2">
                    <span className="w-2 h-2 rounded-none bg-neutral-300" />
                    <span className="font-mono text-xs font-bold text-neutral-200">
                      {req.actionType.toUpperCase()}
                    </span>
                    <span className="font-mono text-xs text-neutral-400">ID: {req.id}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-base font-bold font-mono text-neutral-100">
                      R$ {req.amountBrl.toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Detalhes do Payload & Sessão */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 bg-neutral-900/80 rounded-sm text-xs font-mono text-neutral-300 border border-neutral-800/80 mb-3">
                  <div>
                    <span className="text-neutral-400 block text-[10px]">Sessão de Origem:</span>
                    <span className="text-neutral-200">{req.sessionId}</span>
                  </div>
                  <div>
                    <span className="text-neutral-400 block text-[10px]">Data da Solicitação:</span>
                    <span>{new Date(req.requestedAt).toLocaleString()}</span>
                  </div>
                  <div className="md:col-span-2">
                    <span className="text-neutral-400 block text-[10px]">Payload da Operação:</span>
                    <pre className="mt-1 p-2 bg-neutral-950 rounded-sm border border-neutral-800 text-[11px] text-neutral-300 overflow-x-auto">
                      {JSON.stringify(req.payload, null, 2)}
                    </pre>
                  </div>
                </div>

                {/* Justificativa e Ações */}
                <div className="flex flex-col sm:flex-row items-center gap-2.5">
                  <input
                    type="text"
                    value={decisionReason}
                    onChange={(e) => setDecisionReason(e.target.value)}
                    placeholder="Justificativa da decisão (opcional)..."
                    className="flex-1 bg-neutral-900 border border-neutral-700 rounded-sm px-3 py-1.5 text-xs text-neutral-200 font-mono focus:outline-none focus:border-neutral-400"
                  />
                  <div className="flex items-center space-x-2 w-full sm:w-auto">
                    <button
                      onClick={() => handleResolve(req.id, 'approved')}
                      disabled={resolvingId === req.id}
                      className="flex-1 sm:flex-none px-3.5 py-1.5 bg-neutral-100 hover:bg-white text-neutral-900 font-mono text-xs font-semibold rounded-sm disabled:opacity-50 transition-colors"
                    >
                      {resolvingId === req.id ? 'Gravando...' : 'Aprovar Mutação'}
                    </button>
                    <button
                      onClick={() => handleResolve(req.id, 'rejected')}
                      disabled={resolvingId === req.id}
                      className="flex-1 sm:flex-none px-3.5 py-1.5 bg-neutral-900 hover:bg-neutral-800 text-neutral-300 font-mono text-xs font-semibold rounded-sm border border-neutral-700 disabled:opacity-50 transition-colors"
                    >
                      {resolvingId === req.id ? '...' : 'Rejeitar'}
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Histórico de Decisões */}
      <div className="bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden shadow-sm">
        <div className="p-4 bg-neutral-900/60 border-b border-neutral-800">
          <h3 className="text-sm font-semibold text-neutral-100">
            Histórico de Decisões do Tenant
          </h3>
        </div>

        <div className="p-4 space-y-2 max-h-[350px] overflow-y-auto">
          {historyApprovals.length === 0 ? (
            <div className="text-center py-6 font-mono text-xs text-neutral-400">
              Nenhuma decisão registrada anteriormente.
            </div>
          ) : (
            historyApprovals.map((req) => (
              <div
                key={req.id}
                className="p-3 bg-neutral-900/40 border border-neutral-800 rounded-sm flex flex-wrap items-center justify-between gap-3 text-xs font-mono"
              >
                <div className="flex items-center space-x-3">
                  <span
                    className={`px-2 py-0.5 rounded-sm text-[10px] font-bold ${
                      req.status === 'approved'
                        ? 'bg-neutral-800 text-neutral-100 border border-neutral-600'
                        : 'bg-neutral-900 text-neutral-400 border border-neutral-800'
                    }`}
                  >
                    {req.status.toUpperCase()}
                  </span>
                  <span className="text-neutral-300 font-medium">{req.actionType}</span>
                  <span className="text-neutral-400">({req.id.slice(0, 8)}...)</span>
                </div>

                <div className="flex items-center space-x-4">
                  <span className="text-neutral-200 font-semibold">
                    R$ {req.amountBrl.toFixed(2)}
                  </span>
                  <span className="text-neutral-400">
                    Por: {req.resolvedBy || 'Sistema'}
                  </span>
                  <span className="text-neutral-400 text-[10px]">
                    {req.resolvedAt ? new Date(req.resolvedAt).toLocaleString() : ''}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
