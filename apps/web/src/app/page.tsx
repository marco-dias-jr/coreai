'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTenant } from '@/context/tenant-context';
import { Invoice, TurnResponse, fetchApi } from '@/lib/api';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  steps?: number;
  costUsd?: number;
  status?: string;
  approvalId?: string;
}

export default function ChatConsolePage() {
  const { selectedTenant, refreshPendingApprovals } = useTenant();

  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      role: 'system',
      content: 'Sessão iniciada com governança de IA ativa. PII Redactor, TaskBudgetGuard e HITL configurados.',
      timestamp: new Date().toLocaleTimeString(),
    },
  ]);
  const [inputPrompt, setInputPrompt] = useState('');
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string>('running');
  const [isLoadingTurn, setIsLoadingTurn] = useState(false);

  const [totalCostUsd, setTotalCostUsd] = useState(0);
  const [turnCount, setTurnCount] = useState(0);

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const loadInvoices = useCallback(async () => {
    if (!selectedTenant) return;
    try {
      setIsLoadingInvoices(true);
      const data = await fetchApi<{ tenant: { id: string; name: string }; count: number; invoices: Invoice[] }>(
        `/api/tenants/${selectedTenant.id}/invoices`,
        {},
        selectedTenant.id
      );
      setInvoices(data.invoices || []);
    } catch {
      // Ignora erro silencioso
    } finally {
      setIsLoadingInvoices(false);
    }
  }, [selectedTenant]);

  useEffect(() => {
    loadInvoices();
    setMessages([
      {
        id: 'welcome',
        role: 'system',
        content: `Sessão ativa para ${selectedTenant?.name || 'o tenant'}.`,
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);
    setCurrentSessionId(null);
    setSessionStatus('running');
    setTotalCostUsd(0);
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

    try {
      const payload: { sessionId?: string; message: string } = {
        message: promptText,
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
      setSessionStatus(turnResult.status);

      setTotalCostUsd((prev) => prev + (turnResult.turnCostUsd || 0));
      setTurnCount((prev) => prev + 1);

      const assistantMessage: Message = {
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: turnResult.answer,
        timestamp: new Date().toLocaleTimeString(),
        steps: turnResult.steps,
        costUsd: turnResult.turnCostUsd,
        status: turnResult.status,
        approvalId: turnResult.approvalId,
      };

      setMessages((prev) => [...prev, assistantMessage]);
      await Promise.all([refreshPendingApprovals(), loadInvoices()]);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Falha na execução';
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'system',
          content: `Erro: ${errMsg}`,
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);
    } finally {
      setIsLoadingTurn(false);
    }
  };

  return (
    <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Coluna Esquerda: Chat */}
      <div className="lg:col-span-8 flex flex-col bg-neutral-950 border border-neutral-800 rounded-sm">
        {/* Header */}
        <div className="p-3 bg-neutral-950 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-mono font-bold text-white uppercase">Console Governed Chat</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 text-neutral-300 rounded-sm">
              {sessionStatus}
            </span>
          </div>
          <div className="flex items-center space-x-3 text-xs font-mono text-neutral-400">
            <span>Custo: <strong className="text-white">${totalCostUsd.toFixed(4)}</strong></span>
            <span>Turnos: <strong className="text-white">{turnCount}</strong></span>
          </div>
        </div>

        {/* Mensagens */}
        <div className="flex-1 p-3 overflow-y-auto space-y-3 max-h-[520px] font-mono text-xs">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === 'user' ? 'items-end' : msg.role === 'assistant' ? 'items-start' : 'items-center'
              }`}
            >
              {msg.role === 'system' ? (
                <div className="p-2 border border-neutral-800 bg-neutral-900 text-neutral-400 text-center max-w-lg rounded-sm">
                  {msg.content}
                </div>
              ) : (
                <div
                  className={`max-w-[85%] p-3 border rounded-sm ${
                    msg.role === 'user'
                      ? 'bg-neutral-900 border-neutral-700 text-white'
                      : 'bg-black border-neutral-800 text-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between space-x-4 mb-1 text-[10px] text-neutral-400 border-b border-neutral-800 pb-1">
                    <span>{msg.role === 'user' ? 'OPERADOR' : 'COREAI AGENT'}</span>
                    <span>{msg.timestamp}</span>
                  </div>
                  <div className="whitespace-pre-wrap">{msg.content}</div>

                  {(msg.steps !== undefined || msg.costUsd !== undefined || msg.approvalId) && (
                    <div className="mt-2 pt-1 border-t border-neutral-800 flex items-center space-x-3 text-[10px] text-neutral-400">
                      {msg.steps !== undefined && <span>Passos: {msg.steps}</span>}
                      {msg.costUsd !== undefined && <span>Custo: ${msg.costUsd.toFixed(4)}</span>}
                      {msg.approvalId && <span>Approval: {msg.approvalId.slice(0, 8)}...</span>}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          {isLoadingTurn && (
            <div className="text-xs font-mono text-neutral-400 p-2 border border-neutral-800 bg-neutral-900 rounded-sm">
              Avaliando políticas e executando...
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Cenários Rápidos */}
        <div className="p-2 bg-neutral-950 border-t border-neutral-800 flex flex-wrap gap-1.5 text-xs font-mono">
          <span className="text-[10px] text-neutral-400 self-center uppercase">Cenários:</span>
          <button
            onClick={() => handleSendTurn('Listar todas as faturas')}
            disabled={isLoadingTurn || !selectedTenant}
            className="px-2 py-0.5 border border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 rounded-sm text-[11px]"
          >
            [Listar faturas]
          </button>
          <button
            onClick={() => {
              const openInv = invoices.find((i) => i.status === 'open' || i.status === 'overdue');
              const invId = openInv ? openInv.id : 'inv-1';
              handleSendTurn(`Aplicar crédito promocional de R$ 50 na fatura ${invId}`);
            }}
            disabled={isLoadingTurn || !selectedTenant}
            className="px-2 py-0.5 border border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 rounded-sm text-[11px]"
          >
            [Crédito R$ 50 (Auto)]
          </button>
          <button
            onClick={() => {
              const openInv = invoices.find((i) => i.status === 'open' || i.status === 'overdue');
              const invId = openInv ? openInv.id : 'inv-1';
              handleSendTurn(`Aplicar crédito promocional de R$ 500 na fatura ${invId}`);
            }}
            disabled={isLoadingTurn || !selectedTenant}
            className="px-2 py-0.5 border border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 rounded-sm text-[11px]"
          >
            [Crédito R$ 500 (HITL)]
          </button>
          <button
            onClick={() => {
              const paidInv = invoices.find((i) => i.status === 'paid');
              const invId = paidInv ? paidInv.id : 'inv-paid-1';
              handleSendTurn(`Estornar a fatura ${invId}`);
            }}
            disabled={isLoadingTurn || !selectedTenant}
            className="px-2 py-0.5 border border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 rounded-sm text-[11px]"
          >
            [Estornar Fatura (HITL)]
          </button>
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendTurn(inputPrompt);
          }}
          className="p-2 bg-neutral-950 border-t border-neutral-800 flex items-center space-x-2"
        >
          <input
            type="text"
            value={inputPrompt}
            onChange={(e) => setInputPrompt(e.target.value)}
            disabled={isLoadingTurn || !selectedTenant}
            placeholder={!selectedTenant ? 'Selecione um tenant...' : 'Digite seu comando financeiro...'}
            className="flex-1 bg-black border border-neutral-700 text-white text-xs px-3 py-2 font-mono rounded-sm focus:outline-none focus:border-neutral-500"
          />
          <button
            type="submit"
            disabled={isLoadingTurn || !inputPrompt.trim() || !selectedTenant}
            className="px-4 py-2 bg-white text-black text-xs font-mono font-bold uppercase rounded-sm hover:bg-neutral-200 disabled:opacity-40"
          >
            {isLoadingTurn ? '...' : 'Enviar'}
          </button>
        </form>
      </div>

      {/* Coluna Direita: Faturas */}
      <div className="lg:col-span-4 flex flex-col bg-neutral-950 border border-neutral-800 rounded-sm">
        <div className="p-3 bg-neutral-950 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-mono font-bold text-white uppercase">Faturas do Tenant</span>
            <span className="text-[10px] font-mono px-1 border border-neutral-800 bg-neutral-900 text-neutral-300 rounded-sm">
              {invoices.length}
            </span>
          </div>
          <button
            onClick={loadInvoices}
            disabled={isLoadingInvoices || !selectedTenant}
            className="text-xs font-mono text-neutral-400 hover:text-white"
          >
            {isLoadingInvoices ? '...' : '[Atualizar]'}
          </button>
        </div>

        <div className="flex-1 p-2 space-y-2 overflow-y-auto max-h-[600px] font-mono text-xs">
          {invoices.length === 0 ? (
            <div className="text-center py-8 text-neutral-400">
              Nenhuma fatura encontrada para este tenant.
            </div>
          ) : (
            invoices.map((inv) => (
              <div key={inv.id} className="p-2.5 border border-neutral-800 bg-black rounded-sm">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-white">{inv.id}</span>
                  <span className="text-[10px] px-1 border border-neutral-700 uppercase rounded-sm">{inv.status}</span>
                </div>
                <div className="text-neutral-300">{inv.customerName}</div>
                <div className="flex items-center justify-between mt-1 text-[11px] text-neutral-400 border-t border-neutral-900 pt-1">
                  <span>CPF/CNPJ: {inv.customerTaxId}</span>
                  <span className="text-white font-bold">R$ {inv.amountBrl.toFixed(2)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
