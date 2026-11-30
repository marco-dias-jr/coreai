'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useTenant } from '@/context/tenant-context';
import {
  AgentSession,
  SessionDetail,
  ExecutionSpan,
  ReplayAuditResult,
  ReplayDryRunResult,
  fetchApi,
} from '@/lib/api';

export default function TraceExplorerPage() {
  const { selectedTenant } = useTenant();

  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  // Replay States
  const [auditResult, setAuditResult] = useState<ReplayAuditResult | null>(null);
  const [dryRunResult, setDryRunResult] = useState<ReplayDryRunResult | null>(null);
  const [isRunningReplay, setIsRunningReplay] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);

  // Filtro de span
  const [selectedSpan, setSelectedSpan] = useState<ExecutionSpan | null>(null);

  const loadSessions = useCallback(async () => {
    if (!selectedTenant) return;
    try {
      setIsLoadingSessions(true);
      const res = await fetchApi<{ count: number; sessions: AgentSession[] }>(
        '/api/sessions',
        {},
        selectedTenant.id
      );
      const data = res.sessions || [];
      setSessions(data);
      if (data.length > 0 && !selectedSessionId && data[0]) {
        setSelectedSessionId(data[0].id);
      }
    } catch {
      // Ignora erro
    } finally {
      setIsLoadingSessions(false);
    }
  }, [selectedTenant, selectedSessionId]);

  const loadSessionDetail = useCallback(async (sessionId: string) => {
    if (!selectedTenant) return;
    try {
      setIsLoadingDetail(true);
      setAuditResult(null);
      setDryRunResult(null);
      setReplayError(null);
      setSelectedSpan(null);

      const detail = await fetchApi<SessionDetail>(
        `/api/sessions/${sessionId}`,
        {},
        selectedTenant.id
      );
      setSessionDetail(detail);
      if (detail.spans.length > 0 && detail.spans[0]) {
        setSelectedSpan(detail.spans[0]);
      }
    } catch {
      // Ignora erro
    } finally {
      setIsLoadingDetail(false);
    }
  }, [selectedTenant]);

  useEffect(() => {
    loadSessions();
  }, [selectedTenant, loadSessions]);

  useEffect(() => {
    if (selectedSessionId) {
      loadSessionDetail(selectedSessionId);
    }
  }, [selectedSessionId, loadSessionDetail]);

  const handleRunReplay = async (mode: 'audit' | 'dry_run') => {
    if (!selectedSessionId || !selectedTenant || isRunningReplay) return;
    try {
      setIsRunningReplay(true);
      setReplayError(null);

      if (mode === 'audit') {
        const res = await fetchApi<ReplayAuditResult>(
          `/api/sessions/${selectedSessionId}/replay`,
          {
            method: 'POST',
            body: JSON.stringify({ mode: 'audit' }),
          },
          selectedTenant.id
        );
        setAuditResult(res);
        setDryRunResult(null);
      } else {
        const res = await fetchApi<ReplayDryRunResult>(
          `/api/sessions/${selectedSessionId}/replay`,
          {
            method: 'POST',
            body: JSON.stringify({ mode: 'dry_run' }),
          },
          selectedTenant.id
        );
        setDryRunResult(res);
        setAuditResult(null);
      }
    } catch (err: unknown) {
      setReplayError(err instanceof Error ? err.message : 'Falha ao executar replay');
    } finally {
      setIsRunningReplay(false);
    }
  };

  const getSpanTypeBadge = (type: string) => {
    switch (type) {
      case 'llm_attempt':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-200 border border-neutral-700">LLM Call</span>;
      case 'tool_execution':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-300 border border-neutral-700">Tool Exec</span>;
      case 'budget_block':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-400 border border-neutral-600 font-semibold">Budget Block</span>;
      case 'policy_denied':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-300 border border-neutral-600">Policy Denied</span>;
      case 'approval_resolution':
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-100 border border-neutral-500 font-semibold">HITL Resolution</span>;
      default:
        return <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-400 border border-neutral-800">{type}</span>;
    }
  };

  const getTierBadge = (tier?: string | null) => {
    if (!tier) return null;
    return (
      <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-mono bg-neutral-900 text-neutral-300 border border-neutral-700">
        {tier}
      </span>
    );
  };

  return (
    <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Coluna 1: Lista de Sessões (3 colunas) */}
      <div className="lg:col-span-3 flex flex-col bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden shadow-sm">
        <div className="p-3.5 bg-neutral-900/60 border-b border-neutral-800 flex items-center justify-between">
          <span className="text-sm font-semibold text-neutral-100">Sessões Gravadas</span>
          <button
            onClick={loadSessions}
            disabled={isLoadingSessions}
            className="text-xs text-neutral-400 hover:text-neutral-200 font-mono"
          >
            {isLoadingSessions ? '...' : '↻'}
          </button>
        </div>

        <div className="flex-1 p-2 space-y-1.5 overflow-y-auto max-h-[700px]">
          {sessions.length === 0 ? (
            <div className="p-4 text-center text-xs font-mono text-neutral-400">
              Nenhuma sessão encontrada.
            </div>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelectedSessionId(s.id)}
                className={`w-full text-left p-2.5 rounded-sm border transition-all ${
                  selectedSessionId === s.id
                    ? 'bg-neutral-900 border-neutral-500 shadow-sm'
                    : 'bg-neutral-900/40 border-neutral-800 hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-medium text-neutral-200 truncate max-w-[130px]">
                    {s.id}
                  </span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded-sm border ${
                      s.status === 'completed'
                        ? 'bg-neutral-800 text-neutral-200 border-neutral-600'
                        : s.status === 'awaiting_approval'
                        ? 'bg-neutral-900 text-neutral-100 border-neutral-500 font-semibold'
                        : 'bg-neutral-900 text-neutral-400 border-neutral-800'
                    }`}
                  >
                    {s.status}
                  </span>
                </div>
                <div className="flex items-center justify-between mt-2 text-[10px] font-mono text-neutral-400">
                  <span className="text-neutral-200 font-semibold">
                    ${s.totalCostUsd.toFixed(4)}
                  </span>
                  <span>{s.totalTokens} tokens</span>
                </div>
                <div className="text-[9px] font-mono text-neutral-400 mt-1">
                  {new Date(s.createdAt).toLocaleString()}
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Coluna 2: Timeline de Spans & Ações de Replay (5 colunas) */}
      <div className="lg:col-span-5 flex flex-col bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden shadow-sm">
        <div className="p-3.5 bg-neutral-900/60 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-neutral-100">Timeline de Execution Spans</h3>
            <p className="text-[11px] font-mono text-neutral-400">
              Spans rastreados: {sessionDetail?.spans.length || 0}
            </p>
          </div>

          {/* Botões de Replay */}
          <div className="flex items-center space-x-2">
            <button
              onClick={() => handleRunReplay('audit')}
              disabled={isRunningReplay || !selectedSessionId}
              className="px-2.5 py-1 text-xs font-mono font-medium rounded-sm bg-neutral-900 text-neutral-300 border border-neutral-700 hover:bg-neutral-800 transition-colors disabled:opacity-50"
            >
              Audit Replay
            </button>
            <button
              onClick={() => handleRunReplay('dry_run')}
              disabled={isRunningReplay || !selectedSessionId}
              className="px-2.5 py-1 text-xs font-mono font-medium rounded-sm bg-neutral-100 text-neutral-900 hover:bg-white transition-colors disabled:opacity-50"
            >
              Dry-Run Replay
            </button>
          </div>
        </div>

        {/* Lista de Spans */}
        <div className="flex-1 p-3 space-y-2 overflow-y-auto max-h-[700px]">
          {isLoadingDetail ? (
            <div className="p-6 text-center text-xs font-mono text-neutral-400">
              Carregando spans da sessão...
            </div>
          ) : !sessionDetail || sessionDetail.spans.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-neutral-400">
              Nenhum span registrado nesta sessão.
            </div>
          ) : (
            sessionDetail.spans.map((span) => (
              <div
                key={span.id}
                onClick={() => setSelectedSpan(span)}
                className={`p-3 rounded-sm border cursor-pointer transition-all ${
                  selectedSpan?.id === span.id
                    ? 'bg-neutral-900 border-neutral-500 shadow-sm'
                    : 'bg-neutral-900/40 border-neutral-800 hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center space-x-2">
                    <span className="font-mono text-xs text-neutral-400 font-bold">
                      #{span.stepIndex}
                    </span>
                    {getSpanTypeBadge(span.spanType)}
                    {getTierBadge(span.tier)}
                  </div>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded-sm border ${
                      span.status === 'success'
                        ? 'text-neutral-200 bg-neutral-800 border-neutral-700'
                        : span.status === 'failed'
                        ? 'text-neutral-300 bg-neutral-900 border-neutral-600 font-semibold'
                        : 'text-neutral-400 bg-neutral-900 border-neutral-800'
                    }`}
                  >
                    {span.status}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs font-mono text-neutral-300 mt-1">
                  <span>
                    {span.provider} / {span.model}
                  </span>
                  <span className="text-neutral-400">{span.latencyMs}ms</span>
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 mt-2 pt-1.5 border-t border-neutral-800/80">
                  <span>
                    Tokens: {span.inputTokens} in / {span.outputTokens} out
                  </span>
                  <span className="text-neutral-200 font-semibold">
                    ${span.costUsd.toFixed(5)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Coluna 3: Painel de Inspeção & Comparativo de Replay (4 colunas) */}
      <div className="lg:col-span-4 flex flex-col bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden shadow-sm">
        <div className="p-3.5 bg-neutral-900/60 border-b border-neutral-800">
          <h3 className="text-sm font-semibold text-neutral-100">
            {dryRunResult
              ? 'Resultado Dry-Run Replay'
              : auditResult
              ? 'Resultado Audit Replay'
              : 'Inspeção de Payload & PII Redaction'}
          </h3>
        </div>

        <div className="flex-1 p-3 overflow-y-auto max-h-[700px] text-xs font-mono">
          {replayError && (
            <div className="p-3 mb-3 bg-neutral-900 border border-neutral-700 rounded-sm text-neutral-300 text-xs">
              {replayError}
            </div>
          )}

          {/* Comparativo de Dry-Run */}
          {dryRunResult && (
            <div className="space-y-3">
              <div className="p-2.5 bg-neutral-900 border border-neutral-700 rounded-sm">
                <div className="text-neutral-200 font-bold mb-1">Dry-Run Policy Evaluation</div>
                <div className="text-neutral-400 text-[11px]">
                  Turnos avaliados: {dryRunResult.evaluatedTurns}
                </div>
              </div>

              {dryRunResult.comparisons.map((c) => (
                <div
                  key={c.turnIndex}
                  className="p-3 rounded-sm border bg-neutral-900/40 border-neutral-800"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold text-neutral-200">Turno #{c.turnIndex}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-sm text-[10px] border ${
                        c.match ? 'bg-neutral-800 text-neutral-200 border-neutral-600' : 'bg-neutral-900 text-neutral-100 border-neutral-500 font-semibold'
                      }`}
                    >
                      {c.match ? 'MATCH' : 'DIVERGENCE'}
                    </span>
                  </div>

                  <div className="text-neutral-400 text-[10px] mb-2 truncate">
                    &quot;{c.promptPreview}&quot;
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[10px] pt-2 border-t border-neutral-800">
                    <div>
                      <span className="text-neutral-400 block">Histórico:</span>
                      <span className="text-neutral-300 font-semibold">{c.historical.tier}</span>
                      <div className="text-neutral-400">{c.historical.model}</div>
                    </div>
                    <div>
                      <span className="text-neutral-400 block">Dry-Run:</span>
                      <span className="text-neutral-200 font-semibold">
                        {c.dryRun.suggestedTier}
                      </span>
                      <div className="text-neutral-400">
                        Conf: {(c.dryRun.confidence * 100).toFixed(0)}%
                      </div>
                    </div>
                  </div>
                  {c.dryRun.reasons.length > 0 && (
                    <div className="mt-2 text-[10px] text-neutral-400">
                      Motivos: {c.dryRun.reasons.join(', ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Resultado de Audit Replay */}
          {auditResult && !dryRunResult && (
            <div className="space-y-3">
              <div className="p-2.5 bg-neutral-900 border border-neutral-700 rounded-sm">
                <div className="text-neutral-200 font-bold mb-1">
                  Validação de Integridade: {auditResult.valid ? 'Íntegra' : 'Inconsistente'}
                </div>
                <div className="text-neutral-400 text-[11px]">
                  Turnos: {auditResult.totalTurns} | Spans: {auditResult.totalSpans} | Custo: $
                  {auditResult.totalCostUsd.toFixed(4)}
                </div>
              </div>

              {auditResult.timeline.map((item) => (
                <div key={item.turnIndex} className="p-3 bg-neutral-900/40 border border-neutral-800 rounded-sm">
                  <div className="font-bold text-neutral-200 mb-1">Turno #{item.turnIndex}</div>
                  <div className="text-neutral-300 text-[11px] mb-2 bg-neutral-900 p-2 rounded-sm border border-neutral-800">
                    <span className="text-neutral-400 block text-[9px]">Prompt:</span>
                    {item.userPrompt}
                  </div>
                  <div className="text-neutral-300 text-[11px] bg-neutral-900 p-2 rounded-sm border border-neutral-800">
                    <span className="text-neutral-400 block text-[9px]">Resposta:</span>
                    {item.modelResponse}
                  </div>
                  {item.toolCalls.length > 0 && (
                    <div className="mt-2 space-y-1">
                      <span className="text-[10px] text-neutral-400">Tool Calls:</span>
                      {item.toolCalls.map((tc, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between text-[10px] bg-neutral-900 px-2 py-1 rounded-sm border border-neutral-800"
                        >
                          <span className="text-neutral-300">{tc.toolName}</span>
                          <span className="text-neutral-200">${tc.costUsd.toFixed(4)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Inspeção normal de Span Selecionado */}
          {!dryRunResult && !auditResult && selectedSpan && (
            <div className="space-y-3">
              <div>
                <span className="text-neutral-400 block text-[10px]">ID do Span:</span>
                <span className="text-neutral-200 font-mono text-[11px] break-all">
                  {selectedSpan.id}
                </span>
              </div>

              <div>
                <span className="text-neutral-400 block text-[10px]">Raw Input (Sanitizado com PII Redactor):</span>
                <pre className="mt-1 p-2 bg-neutral-900/80 border border-neutral-800 rounded-sm text-[11px] text-neutral-300 whitespace-pre-wrap max-h-48 overflow-y-auto">
                  {selectedSpan.rawInput || '(Vazio)'}
                </pre>
              </div>

              <div>
                <span className="text-neutral-400 block text-[10px]">Raw Output (Sanitizado com PII Redactor):</span>
                <pre className="mt-1 p-2 bg-neutral-900/80 border border-neutral-800 rounded-sm text-[11px] text-neutral-300 whitespace-pre-wrap max-h-48 overflow-y-auto">
                  {selectedSpan.rawOutput || '(Vazio)'}
                </pre>
              </div>

              {selectedSpan.metadata && Object.keys(selectedSpan.metadata).length > 0 && (
                <div>
                  <span className="text-neutral-400 block text-[10px]">Metadados:</span>
                  <pre className="mt-1 p-2 bg-neutral-900/80 border border-neutral-800 rounded-sm text-[10px] text-neutral-400 overflow-x-auto">
                    {JSON.stringify(selectedSpan.metadata, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {!dryRunResult && !auditResult && !selectedSpan && (
            <div className="text-center py-12 text-neutral-400">
              Selecione um span na timeline para inspecionar payloads sanitizados.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
