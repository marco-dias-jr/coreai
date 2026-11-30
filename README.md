# CoreAi — Governed Billing Operations Platform

Plataforma B2B de automação financeira governada por Inteligência Artificial com isolamento multi-tenant estrito, controle de orçamento por tarefa, anonimização de PII em runtime, auditoria imutável via ledger append-only e alçadas de aprovação humana (*Human-in-the-Loop*).

---

## 🏛️ Os 4 Pilares de Governança

```
                                  [ Requisição do Usuário ]
                                             │
                       ┌─────────────────────┴─────────────────────┐
                       ▼                                           ▼
             [ 1. PRIVACIDADE & MULTI-TENANCY ]          [ 2. ROTEAMENTO & CUSTO ]
             • PII Redactor bidirecional                 • PolicyRouter (FAST vs SMART)
             • Header x-tenant-id obrigatório            • TaskBudgetGuard (Teto USD)
             • Filtro estrito de tenant no Drizzle       • Fallback Chain resiliente
                       │                                           │
                       └─────────────────────┬─────────────────────┘
                                             ▼
                                  [ RESILIENT LLM RUNNER ]
                                             │
                       ┌─────────────────────┴─────────────────────┐
                       ▼                                           ▼
             [ 3. RESILIÊNCIA & IDEMPOTÊNCIA ]           [ 4. RAIO DE ALCANCE & HITL ]
             • IDEMPOTENCY_PEPPER com HMAC SHA-256       • Tenant Tool Sandbox Allowlist
             • Ledger append-only imutável               • Alçadas Financeiras (auto_approve_limit)
             • Session Replay (Audit vs Dry-Run)         • Fila HITL (Aprovação Humana)
                                                         • Eval Harness & CI Release Gate
```

### 1. Privacidade & Multi-Tenancy Estrito
- **PII Redactor Bidirecional**: Detecta e sanitiza CPFs, CNPJs, emails, telefones e nomes antes de qualquer envio ao modelo de linguagem (`[CPF_1]`, `[EMAIL_1]`). Os dados reais só são restaurados pontualmente no momento da execução das ferramentas (tools). Logs, traces e spans gravam apenas payloads anonimizados.
- **Tenant Scoping Universal**: Toda consulta ao banco Neon PostgreSQL via Drizzle ORM é obrigatoriamente filtrada por `tenant_id`. Não existem rotas de acesso global nem compartilhamento de chaves ou cache entre clientes.

### 2. Roteamento por Complexidade & Task Budget Guard
- **Policy Router**: Avalia deterministicamente o turno do usuário classificando em `SIMPLE_LOOKUP` (roteado para o tier `FAST` — modelo rápido e econômico) e `HIGH_RISK_OR_COMPLEX` (roteado para o tier `SMART` — modelo com capacidade avançada de raciocínio financeiro).
- **Task Budget Guard**: Estima previamente os tokens e custo em USD de cada turno. Se o custo acumulado da sessão somado à estimativa ultrapassar `tenants.per_task_budget_usd`, a requisição é interceptada antes de invocar o LLM, gravando span de `BUDGET_EXCEEDED` e degradando com resposta previsível.

### 3. Resiliência, Idempotência & Session Replay
- **Fallback Chain com Contabilização Justa**: Se o modelo primário sofrer timeout ou rate limit, o runner recorre automaticamente a provedores de fallback. Tentativas com falha têm seus tokens e custos integralmente gravados em `execution_spans` para auditoria financeira precisa.
- **Ledger Append-Only com Idempotency Pepper**: Mutações financeiras (créditos e estornos) gravam lançamentos imutáveis na tabela `ledger_entries`. A chave de idempotência utiliza hash HMAC SHA-256 combinado a um segredo (`IDEMPOTENCY_PEPPER`), protegendo o sistema contra chamadas duplicadas.
- **Session Replay Determinístico**:
  - `audit`: Reconstrói a árvore de execução a partir dos spans históricos sem alterar o estado do banco.
  - `dry_run`: Re-avalia os prompts históricos contra o roteador de políticas atual para benchmarking e detecção de divergências.

### 4. Raio de Alcance Limitado & Human-in-the-Loop (HITL)
- **Tool Sandbox**: Nenhuma tool é executada sem validação prévia na lista `tenants.allowed_tools`. Violações registram span com `POLICY_DENIED`.
- **Alçadas e Fila de Aprovação**: Mutações que excedam o limite configurado em `tenants.auto_approve_limit_brl` ou ferramentas de alto risco (ex.: `refund_invoice`) suspendem a sessão no status `awaiting_approval` e criam uma solicitação em `approval_requests`. O ledger só é alterado após resolução humana explícita (`POST /api/approvals/:id/resolve`).
- **Eval Harness & CI Gate**: Bateria automatizada de 12 casos de teste de governança (`evals/golden-cases.json`) com validação determinística e rubrica LLM-as-a-judge (1 a 5). Falhas abaixo de 85% de aprovação abortam o pipeline de CI.

---

## 🛠️ Stack Tecnológica

| Camada | Tecnologias |
| :--- | :--- |
| **Monorepo** | pnpm Workspaces, Turborepo / TypeScript Project References |
| **Backend API** | NestJS 11, Fastify / Express, Zod Pipes, Reflection Metadata |
| **Database & ORM** | PostgreSQL (Neon Serverless), Drizzle ORM, Drizzle Kit |
| **Frontend Web** | Next.js 15 (App Router), React 19, Tailwind CSS v4, Context API |
| **Multi-Provider LLM** | Google Gemini (`@google/genai`), Groq / OpenAI API, Ollama |
| **Testes & Evals** | Vitest, TypeScript CLI (`tsc`), tsx, Eval Harness próprio |

---

## ⚙️ Variáveis de Ambiente (`.env`)

Copie o arquivo `.env.example` para `.env` na raiz do projeto ou configure as seguintes variáveis:

```ini
# Database (Neon PostgreSQL)
DATABASE_URL="postgresql://usuario:senha@ep-long-sound-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"

# API & Server
PORT=3001
NODE_ENV=development

# Web Frontend
NEXT_PUBLIC_API_URL="http://localhost:3001"

# Segredos de Idempotência
IDEMPOTENCY_PEPPER="super-secret-pepper-key-for-financial-idempotency"

# Multi-Provider LLM Configuration
LLM_FAST_PROVIDER="groq"
LLM_FAST_MODEL="llama-3.1-8b-instant"
LLM_SMART_PROVIDER="gemini"
LLM_SMART_MODEL="gemini-2.5-flash"
LLM_FALLBACK_PROVIDER="ollama"
LLM_FALLBACK_MODEL="llama3.2"

# API Keys
GEMINI_API_KEY="AIzaSy..."
GROQ_API_KEY="gsk_..."
OLLAMA_BASE_URL="http://localhost:11434"

# Eval CI Gate
MIN_PASS_RATE=0.85
```

---

## 🚀 Como Executar o Projeto

### 1. Instalar Dependências e Compilar Pacotes Compartilhados
```powershell
pnpm install
```

### 2. Configurar o Banco de Dados (Drizzle + Neon)
```powershell
# Gerar arquivos de migração SQL
pnpm db:generate

# Aplicar migrações no banco de dados
pnpm db:migrate

# Popular dados iniciais (Tenants Acme Corp / Globex e Faturas)
pnpm db:seed
```

> **Dica**: Caso precise recriar o esquema do zero, utilize `pnpm db:reset` (executa wipe seguro, migração e seed sequencialmente).

### 3. Subir API e Console Web em Paralelo (Comando Unificado)
```powershell
pnpm dev:all
```
- **Console Web B2B**: [http://localhost:3000](http://localhost:3000)
- **API NestJS**: [http://localhost:3001](http://localhost:3001)

### 4. Executar Testes Unitários
```powershell
pnpm test
```
Executa a suíte de 83 testes automatizados (PII Redactor, Policy Router, Task Budget Guard, Resilient Runner, Billing Tools, Approval Service e Session Replay).

### 5. Executar o Eval Harness & CI Release Gate
```powershell
# Modo Mock / Determinístico (validação rápida sem consumo de quota)
pnpm eval

# Modo Live (avaliação contra banco e LLM real)
pnpm eval --live
```

---

## 📂 Estrutura do Monorepo

```
coreai/
├── apps/
│   ├── api/                     # Backend NestJS (Clean Architecture)
│   │   ├── src/
│   │   │   ├── billing/         # Tools financeiras, ledger e repositório
│   │   │   ├── budget/          # TaskBudgetGuardService
│   │   │   ├── db/              # Schema Drizzle, migrações e seed
│   │   │   ├── llm/             # Adapters Gemini/Groq/Ollama, PolicyRouter e Resilient Runner
│   │   │   ├── orchestrator/    # AgentOrchestrator, ApprovalService e SessionReplayService
│   │   │   ├── pii/             # PiiRedactorService bidirecional
│   │   │   └── presentation/    # Controllers REST e Decorators de Tenant
│   └── web/                     # Frontend Next.js 15
│       ├── src/
│       │   ├── app/             # Rotas: / (Chat), /traces (Explorer) e /approvals (HITL)
│       │   ├── components/      # TopNav, Badges e Controles Operacionais
│       │   └── context/         # TenantContext e injeção automática de x-tenant-id
├── evals/
│   ├── golden-cases.json        # 12 casos padrão (Lookups, Limites, Injections e HITL)
│   └── run-evals.ts             # Eval Runner com LLM-as-a-judge e CI Release Gate
├── packages/
│   └── shared/                  # Schemas Zod, tipos de domínio e precificação de LLMs
└── package.json                 # Scripts raiz (dev:all, eval, test, typecheck, build)
```

---

## 🛡️ Decisões de Arquitetura & Trade-offs

1. **Valores Monetários em Centavos (`amount_cents bigint`)**:
   - Evita inconsistências de arredondamento de ponto flutuante em JavaScript/PostgreSQL. Na visualização, os valores são formatados para o padrão BRL (`R$ 0,00`).
2. **Ledger Append-Only**:
   - Lançamentos no livro razão nunca são alterados ou excluídos (`UPDATE`/`DELETE`). Estornos geram contrapartidas imutáveis do tipo `refund` ou `credit` com rastreabilidade total de operador e timestamp.
3. **Contabilização de Tokens em Tentativas com Falha**:
   - Se um provedor LLM falhar por erro de sintaxe ou timeout parcial, os tokens consumidos na tentativa abortada continuam sendo computados no orçamento da tarefa (`TaskBudgetGuard`), impedindo que falhas em loop gerem custos ocultos.
4. **Reconstrução de Sessão a partir de Spans**:
   - O histórico conversacional multi-turno é derivado diretamente dos registros de `execution_spans`. Isso elimina a necessidade de tabelas intermediárias de mensagens e garante que o histórico espelhe exatamente o que foi auditado.
