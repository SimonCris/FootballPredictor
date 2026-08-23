/**
 * Tipi condivisi per l'AI Supervisor: il modulo non ricalcola i mercati,
 * ma valuta i candidati gia' prodotti dal motore deterministico per scegliere
 * il best pick finale tramite un modello ONNX addestrato offline.
 */

/**
 * Rappresenta una singola candidata proveniente da uno dei mercati gia'
 * calcolati dal motore statistico, prima dell'eventuale scoring AI.
 */
export interface MarketCandidate {
  marketKey: string;
  marketLabel: string;
  outcomeLabel: string;
  probability: number;
  confidence: number;
  estimatedOdds: number;
  isCombo: boolean;
}

/**
 * Feature di contesto/corredo della singola candidata: la maggior parte e'
 * condivisa dal match, mentre le accuratezze storiche dipendono dal marketKey.
 */
export interface MatchContextFeatures {
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  homeFormScore: number;
  awayFormScore: number;
  standingsDelta: number;
  headToHeadDelta: number;
  marketSkew: number;
  bookmakersCount: number;
  insufficientData: number;
  historicalMarketAccuracy: number;
  historicalLeagueAccuracy: number;
}

/**
 * Feature specifiche del singolo mercato/candidato, combinate poi con il
 * contesto partita per costruire il vettore finale dato in input al modello.
 */
export interface MarketFeatures {
  probability: number;
  confidence: number;
  fairOdds: number;
  oddsAttractiveness: number;
  spreadVsComplement: number;
  marketTypeCode: number;
  marketComplexity: number;
}

/**
 * Ordine CANONICO delle feature: e' il contratto condiviso tra backend
 * TypeScript, script Python di training e modello ONNX esportato.
 *
 * IMPORTANTE: le nuove feature vanno sempre appese in fondo per preservare
 * l'ordine delle prime 16 gia' usate dal modello dummy/placeholder esistente.
 */
export const FEATURE_NAMES = [
  'probability',
  'confidence',
  'fairOdds',
  'oddsAttractiveness',
  'spreadVsComplement',
  'marketTypeCode',
  'marketComplexity',
  'expectedGoalsHome',
  'expectedGoalsAway',
  'homeFormScore',
  'awayFormScore',
  'standingsDelta',
  'headToHeadDelta',
  'marketSkew',
  'bookmakersCount',
  'insufficientData',
  'historicalMarketAccuracy',
  'historicalLeagueAccuracy',
] as const;

export const FEATURE_COUNT = FEATURE_NAMES.length;

/** Risultato della valutazione AI/fallback per una singola candidata. */
export interface AiSupervisorCandidateResult {
  candidate: MarketCandidate;
  scoreAI: number;
  scoreFallback: number;
  usedFallback: boolean;
}

/** Risultato completo della valutazione AI Supervisor su tutti i candidati. */
export interface AiSupervisorResult {
  enabled: boolean;
  usedFallback: boolean;
  modelVersion?: string;
  bestPick: MarketCandidate;
  scoreAI?: number;
  scoreFallback: number;
  alternatives: AiSupervisorCandidateResult[];
}
