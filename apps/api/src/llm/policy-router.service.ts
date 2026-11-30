import { Injectable } from '@nestjs/common';
import { Tier } from './llm.types';

export type Complexity = 'SIMPLE_LOOKUP' | 'STANDARD_OPERATION' | 'HIGH_RISK_OR_COMPLEX';

export interface RoutingDecision {
  complexity: Complexity;
  tier: Tier;
  routingReason: string;
  matchedRules: string[];
  source: 'keyword_rules' | 'lightweight_heuristic';
}

export interface PolicyRouterOptions { tierByComplexity?: Partial<Record<Complexity, Tier>> }

const DEFAULT_TIERS: Record<Complexity, Tier> = {
  SIMPLE_LOOKUP: 'FAST',
  // Operations may call tools that move money; small models are unreliable at tool use, so default to SMART.
  STANDARD_OPERATION: 'SMART',
  HIGH_RISK_OR_COMPLEX: 'SMART',
};

const normalize = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const HIGH_RISK_RULES: { name: string; pattern: RegExp }[] = [
  { name: 'estorno/reembolso', pattern: /estorn|reembols|refund/ },
  { name: 'cancelamento', pattern: /cancel/ },
  { name: 'pro-rata', pattern: /pro[\s-]?rata/ },
  { name: 'contestacao/chargeback', pattern: /contest|chargeback|disputa/ },
  { name: 'multi-fatura', pattern: /multi[\s-]?faturas?|(multiplas|varias|todas as|diversas) faturas|\d+ faturas/ },
  { name: 'renegociacao/desconto', pattern: /renegoci|parcelamento|desconto|abatimento/ },
  { name: 'baixa/write-off', pattern: /write[\s-]?off|baixa contabil|perdao|inadimpl/ },
  { name: 'fraude', pattern: /fraude|golpe/ },
];

const SIMPLE_PATTERN = /\b(qual|quais|quando|quanto|consult\w*|status|situacao|vencimento|vence|segunda via|saldo|mostre|mostrar|exib\w*|listar?)\b/;
const ACTION_PATTERN = /\b(envi\w*|aplic\w*|alter\w*|emit\w*|ger(?:e|ar)|atualiz\w*|corrij\w*|corrig\w*|registr\w*|remov\w*|exclu\w*|lanc\w*|marc\w*|bax\w*|pag(?:ue|ar))\b/g;
const INVOICE_REF = /\b(?:fatura|invoice|inv)[\s#:-]*[a-z0-9-]*\d[a-z0-9-]*/g;

interface Classification {
  complexity: Complexity; matchedRules: string[]; source: RoutingDecision['source']; why: string;
}

@Injectable()
export class PolicyRouterService {
  private readonly tiers: Record<Complexity, Tier>;

  constructor(options: PolicyRouterOptions = {}) {
    this.tiers = { ...DEFAULT_TIERS, ...options.tierByComplexity };
  }

  route(userTurn: string): RoutingDecision {
    const { complexity, matchedRules, source, why } = this.classify(userTurn);
    const tier = this.tiers[complexity];
    return { complexity, tier, matchedRules, source, routingReason: `${complexity} -> ${tier}: ${why}` };
  }

  private classify(turn: string): Classification {
    const text = normalize(turn);

    // 1) deterministic keyword rules (high risk always wins)
    const matched = HIGH_RISK_RULES.filter((r) => r.pattern.test(text)).map((r) => r.name);
    const invoiceRefs = new Set(text.match(INVOICE_REF) ?? []).size;
    if (invoiceRefs >= 2) matched.push('multi-fatura');
    if (matched.length > 0) {
      const rules = [...new Set(matched)];
      return { complexity: 'HIGH_RISK_OR_COMPLEX', matchedRules: rules, source: 'keyword_rules',
        why: `financial risk keywords: ${rules.join(', ')}` };
    }

    const actions = text.match(ACTION_PATTERN) ?? [];
    if (SIMPLE_PATTERN.test(text) && actions.length === 0) {
      return { complexity: 'SIMPLE_LOOKUP', matchedRules: ['lookup'], source: 'keyword_rules',
        why: 'read-only lookup phrasing with no action verbs' };
    }

    // 2) lightweight deterministic fallback (no model call): score by size and number of actions
    const words = text.split(/\s+/).filter(Boolean).length;
    const score = actions.length + (words > 40 ? 1 : 0);
    if (score >= 3) {
      return { complexity: 'HIGH_RISK_OR_COMPLEX', matchedRules: [], source: 'lightweight_heuristic',
        why: `${actions.length} action verbs and ${words} words suggest a compound request` };
    }
    if (score === 0 && words <= 12) {
      return { complexity: 'SIMPLE_LOOKUP', matchedRules: [], source: 'lightweight_heuristic',
        why: 'short turn with no action verbs' };
    }
    return { complexity: 'STANDARD_OPERATION', matchedRules: [], source: 'lightweight_heuristic',
      why: `${actions.length} action verb(s), ${words} words` };
  }
}
