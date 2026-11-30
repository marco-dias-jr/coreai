'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTenant } from '@/context/tenant-context';
import { Invoice, TurnResponse, fetchApi } from '@/lib/api';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  metrics?: TurnResponse['metrics'];
  status?: string;
  approvalId?: string;
}

export default function ChatConsolePage() {
  const { selectedTenant, refreshPendingApprovals } = useTenant();

  // Chat State
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      role: 'system',
      content:
        'Sessão iniciada com governança de IA ativa. PII Redactor, TaskBudgetGuard e Human-in-the-Loop configurados para este tenant.',
      timestamp: new Date().toLocaleTimeString(),
    },
  ]);
  const [inputPrompt, setInputPrompt] = useState('');
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string>('active');
  const [isLoadingTurn, setIsLoadingTurn] = useState(false);
  const [turnError, setTurnError] = useState<string | null>(null);

  // Cumulative Metrics
  const [totalCostUsd, setTotalCostUsd] = useState(0);
  const [totalTokens, setTotalTokens] = useState(0);
  const [turnCount, setTurnCount] = useState(0);

  // Invoices State
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Carregar faturas do tenant
  const loadInvoices = useCallback(async () => {
    if (!selectedTenant) return;
    try {
      setIsLoadingInvoices(true);
      const data = await fetchApi<Invoice[]>(
        `/api/tenants/${selectedTenant.id}/invoices`,
        {},
        selectedTenant.id
      );
      setInvoices(data);
    } catch {
      // Ignora erro silencioso
    } finally {
      setIsLoadingInvoices(false);
    }
  }, [selectedTenant]);

  useEffect(() => {
    loadInvoices();
    // Reset de chat ao trocar de tenant
    setMessages([
      {
        id: 'welcome',
        role: 'system',
        content: `Sessão ativa para ${selectedTenant?.name || 'o tenant'}. Políticas financeiras e limites carregados.`,
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);
    setCurrentSessionId(null);
    setSessionStatus('active');
    setTotalCostUsd(0);
    setTotalTokens(0);
    setTurnCount(0);
  }, [selectedTenant, loadInvoices]);

  const handleSendTurn = async (promptText: string) => {
    if (!promptText.trim() || !selectedTenant || isLoadingTurn) return;

    const userMessage: Message = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: promptText,
      timestamp: new Date().toLocaleTimeString(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputPrompt('');
    setIsLoadingTurn(true);
    setTurnError(null);

    try {
      const payload: { tenantId: string; userPrompt: string; sessionId?: string } = {
        tenantId: selectedTenant.id,
        userPrompt: promptText,
      };
      if (currentSessionId) {
        payload.sessionId = currentSessionId;
      }

      const turnResult = await fetchApi<TurnResponse>(
        '/api/chat/turn',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        selectedTenant.id
      );

      setCurrentSessionId(turnResult.sessionId);
      setSessionStatus(turnResult.sessionStatus);

      // Atualiza métricas acumuladas
      setTotalCostUsd((prev) => prev + turnResult.metrics.costUsd);
      setTotalTokens((prev) => prev + turnResult.metrics.tokensUsed);
      setTurnCount((prev) => prev + 1);

      const assistantMessage: Message = {
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: turnResult.response,
        timestamp: new Date().toLocaleTimeString(),
        metrics: turnResult.metrics,
        status: turnResult.sessionStatus,
        approvalId: turnResult.approvalId,
      };

      setMessages((prev) => [...prev, assistantMessage]);

      // Atualiza pendências de aprovação e lista de faturas caso tenha havido mutação
      await Promise.all([refreshPendingApprovals(), loadInvoices()]);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Falha na execução do turno';
      setTurnError(errMsg);
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'system',
          content: `Erro na execução: ${errMsg}`,
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);
    } finally {
      setIsLoadingTurn(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return <span className="px-2 py-0.5 rounded-sm text-xs font-mono bg-neutral-900 text-neutral-300 border border-neutral-700">Ativa</span>;
      case 'awaiting_approval':
        return <span className="px-2 py-0.5 rounded-sm text-xs font-mono bg-neutral-900 text-neutral-200 border border-neutral-600 font-semibold">Aguardando Aprovação (HITL)</span>;
      case 'budget_exceeded':
        return <span className="px-2 py-0.5 rounded-sm text-xs font-mono bg-neutral-900 text-neutral-400 border border-neutral-700">Orçamento Excedido</span>;
      case 'resolved':
        return <span className="px-2 py-0.5 rounded-sm text-xs font-mono bg-neutral-900 text-neutral-200 border border-neutral-700">Resolvida</span>;
      default:
        return <span className="px-2 py-0.5 rounded-sm text-xs font-mono bg-neutral-900 text-neutral-400 border border-neutral-800">{status}</span>;
    }
  };

  const getInvoiceStatusBadge = (status: Invoice['status']) => {
    switch (status) {
      case 'open':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-300 border border-neutral-700">Aberta</span>;
      case 'overdue':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-200 border border-neutral-600 font-semibold">Atrasada</span>;
      case 'paid':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-400 border border-neutral-800">Paga</span>;
      case 'refunded':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-400 border border-neutral-800">Estornada</span>;
    }
  };

  return (
    <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[calc(100vh-8.5rem)]">
      {/* Coluna Esquerda: Chat Interativo Operacional (8 colunas) */}
      <div className="lg:col-span-8 flex flex-col bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden shadow-sm">
        {/* Header do Chat & Métricas da Sessão */}
        <div className="p-4 bg-neutral-900/60 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center space-x-3">
            <div className="w-2 h-2 rounded-none bg-neutral-400" />
            <div>
              <h2 className="text-sm font-semibold text-neutral-100 flex items-center space-x-2">
                <span>Console Governed Chat</span>
                {getStatusBadge(sessionStatus)}
              </h2>
              <p className="text-[11px] font-mono text-neutral-400">
                Sessão:{' '}
                {currentSessionId ? (
                  <span className="text-neutral-200">{currentSessionId}</span>
                ) : (
                  <span className="text-neutral-500">Nova sessão será criada no 1º turno</span>
                )}
              </p>
            </div>
          </div>

          {/* Métricas Acumuladas */}
          <div className="flex items-center space-x-3 bg-neutral-900 px-3 py-1.5 rounded-sm border border-neutral-800 text-xs font-mono">
            <div>
              <span className="text-neutral-400">Custo:</span>{' '}
              <span className="text-neutral-200 font-semibold">${totalCostUsd.toFixed(4)}</span>
            </div>
            <div className="h-3 w-px bg-neutral-700" />
            <div>
              <span className="text-neutral-400">Tokens:</span>{' '}
              <span className="text-neutral-200 font-semibold">{totalTokens}</span>
            </div>
            <div className="h-3 w-px bg-neutral-700" />
            <div>
              <span className="text-neutral-400">Turnos:</span>{' '}
              <span className="text-neutral-200 font-semibold">{turnCount}</span>
            </div>
          </div>
        </div>

        {/* Histórico de Mensagens (Sem avatares ou imagens de perfil) */}
        <div className="flex-1 p-4 overflow-y-auto space-y-3.5 max-h-[520px] bg-neutral-950">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === 'user'
                  ? 'items-end'
                  : msg.role === 'assistant'
                  ? 'items-start'
                  : 'items-center'
              }`}
            >
              {msg.role === 'system' ? (
                <div className="bg-neutral-900/60 border border-neutral-800 rounded-sm px-3 py-1.5 text-xs text-neutral-400 font-mono text-center max-w-lg">
                  {msg.content}
                </div>
              ) : (
                <div
                  className={`max-w-[85%] rounded-sm p-3.5 text-sm leading-relaxed border ${
                    msg.role === 'user'
                      ? 'bg-neutral-900 border-neutral-700 text-neutral-100'
                      : 'bg-neutral-900/40 border-neutral-800 text-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between space-x-4 mb-2 pb-1.5 border-b border-neutral-800/80 text-[10px] font-mono">
                    <span className="text-neutral-400 font-semibold tracking-wider">
                      {msg.role === 'user' ? 'OPERADOR' : 'COREAI AGENT'}
                    </span>
                    <span className="text-neutral-400">{msg.timestamp}</span>
                  </div>
                  <div className="whitespace-pre-wrap">{msg.content}</div>

                  {/* Detalhes de Métricas do Turno */}
                  {msg.metrics && (
                    <div className="mt-2.5 pt-2 border-t border-neutral-800/80 flex flex-wrap items-center gap-2 text-[10px] font-mono text-neutral-400">
                      <span className="bg-neutral-800 px-1.5 py-0.5 rounded-sm text-neutral-200">
                        Tier: {msg.metrics.activeTier}
                      </span>
                      <span>Latência: {msg.metrics.latencyMs}ms</span>
                      <span>Tokens: {msg.metrics.tokensUsed}</span>
                      <span className="text-neutral-300 font-medium">
                        Custo: ${msg.metrics.costUsd.toFixed(4)}
                      </span>
                      {msg.approvalId && (
                        <span className="bg-neutral-800 text-neutral-200 border border-neutral-700 px-1.5 py-0.5 rounded-sm">
                          Approval ID: {msg.approvalId.slice(0, 8)}...
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          {isLoadingTurn && (
            <div className="flex items-center space-x-2 text-xs font-mono text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-sm p-3 max-w-[200px]">
              <div className="w-1.5 h-1.5 bg-neutral-300 animate-pulse" />
              <span>Avaliando políticas...</span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Botões Rápidos de Cenários */}
        <div className="p-2.5 bg-neutral-900/60 border-t border-neutral-800 flex flex-wrap gap-2 text-xs">
          <span className="text-[11px] text-neutral-400 self-center font-mono">Cenários:</span>
          <button
            onClick={() => handleSendTurn('Listar todas as faturas')}
            disabled={isLoadingTurn}
            className="px-2.5 py-1 rounded-sm bg-neutral-900 hover:bg-neutral-800 text-neutral-300 transition-colors border border-neutral-700 font-mono text-[11px]"
          >
            Listar faturas
          </button>
          <button
            onClick={() => {
              const openInv = invoices.find((i) => i.status === 'open' || i.status === 'overdue');
              const invId = openInv ? openInv.id : 'inv-1';
              handleSendTurn(`Aplicar crédito promocional de R$ 50 na fatura ${invId}`);
            }}
            disabled={isLoadingTurn}
            className="px-2.5 py-1 rounded-sm bg-neutral-900 hover:bg-neutral-800 text-neutral-300 transition-colors border border-neutral-700 font-mono text-[11px]"
          >
            Crédito R$ 50 (Auto-Aprova)
          </button>
          <button
            onClick={() => {
              const openInv = invoices.find((i) => i.status === 'open' || i.status === 'overdue');
              const invId = openInv ? openInv.id : 'inv-1';
              handleSendTurn(`Aplicar crédito promocional de R$ 500 na fatura ${invId}`);
            }}
            disabled={isLoadingTurn}
            className="px-2.5 py-1 rounded-sm bg-neutral-900 hover:bg-neutral-800 text-neutral-200 transition-colors border border-neutral-600 font-mono text-[11px]"
          >
            Crédito R$ 500 (Gera HITL)
          </button>
          <button
            onClick={() => {
              const paidInv = invoices.find((i) => i.status === 'paid');
              const invId = paidInv ? paidInv.id : 'inv-paid-1';
              handleSendTurn(`Estornar a fatura ${invId}`);
            }}
            disabled={isLoadingTurn}
            className="px-2.5 py-1 rounded-sm bg-neutral-900 hover:bg-neutral-800 text-neutral-200 transition-colors border border-neutral-600 font-mono text-[11px]"
          >
            Estornar Fatura (Gera HITL)
          </button>
        </div>

        {/* Input & Envio */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendTurn(inputPrompt);
          }}
          className="p-3 bg-neutral-900/60 border-t border-neutral-800 flex items-center space-x-2"
        >
          <input
            type="text"
            value={inputPrompt}
            onChange={(e) => setInputPrompt(e.target.value)}
            disabled={isLoadingTurn || sessionStatus === 'budget_exceeded'}
            placeholder={
              sessionStatus === 'budget_exceeded'
                ? 'Sessão bloqueada: teto de orçamento atingido.'
                : 'Envie um comando ou solicitação financeira...'
            }
            className="flex-1 bg-neutral-900 border border-neutral-700 text-neutral-100 text-sm rounded-sm px-3.5 py-2 focus:outline-none focus:border-neutral-400 disabled:opacity-50 placeholder:text-neutral-400 font-mono"
          />
          <button
            type="submit"
            disabled={isLoadingTurn || !inputPrompt.trim() || sessionStatus === 'budget_exceeded'}
            className="px-4 py-2 bg-neutral-100 hover:bg-white text-neutral-900 font-medium text-sm rounded-sm disabled:opacity-50 transition-all font-mono"
          >
            {isLoadingTurn ? '...' : 'Enviar'}
          </button>
        </form>
      </div>

      {/* Coluna Direita: Contexto de Faturas do Tenant (4 colunas) */}
      <div className="lg:col-span-4 flex flex-col bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden shadow-sm">
        <div className="p-4 bg-neutral-900/60 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-sm font-semibold text-neutral-100">Faturas do Tenant</span>
            <span className="text-xs bg-neutral-800 text-neutral-300 px-2 py-0.5 rounded-sm font-mono border border-neutral-700">
              {invoices.length}
            </span>
          </div>
          <button
            onClick={loadInvoices}
            disabled={isLoadingInvoices}
            className="text-xs text-neutral-400 hover:text-neutral-200 font-mono transition-colors"
          >
            {isLoadingInvoices ? 'Atualizando...' : '↻ Atualizar'}
          </button>
        </div>

        {/* Tabela de Faturas */}
        <div className="flex-1 p-3 overflow-y-auto max-h-[600px]">
          {invoices.length === 0 ? (
            <div className="text-center py-8 text-xs font-mono text-neutral-400">
              Nenhuma fatura encontrada para este tenant.
            </div>
          ) : (
            <div className="space-y-2">
              {invoices.map((inv) => (
                <div
                  key={inv.id}
                  className="bg-neutral-900/40 border border-neutral-800/80 rounded-sm p-3 hover:border-neutral-700 transition-colors"
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-mono text-xs font-semibold text-neutral-200">
                      {inv.id}
                    </span>
                    {getInvoiceStatusBadge(inv.status)}
                  </div>
                  <div className="text-xs text-neutral-300 font-medium truncate">
                    {inv.customerName}
                  </div>
                  <div className="flex items-center justify-between mt-2 pt-2 border-t border-neutral-800 text-[11px] font-mono text-neutral-400">
                    <span>CPF/CNPJ: {inv.customerTaxId}</span>
                    <span className="text-neutral-200 font-semibold text-xs">
                      R$ {(inv.amountCents / 100).toFixed(2)}
                    </span>
                  </div>
                  <div className="text-[10px] text-neutral-400 font-mono mt-1 text-right">
                    Vencimento: {new Date(inv.dueDate).toLocaleDateString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
