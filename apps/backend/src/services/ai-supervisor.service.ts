import fs from 'fs';
import path from 'path';
import { DataSource } from 'typeorm';
import { buildCandidateFeatureSets } from '../ai/feature-builder';
import { env } from '../config/env';
import { AppDataSource } from '../db/data-source';
import { Prediction } from '../types/domain';
import {
  AiSupervisorCandidateResult,
  AiSupervisorResult,
  MarketCandidate,
} from '../types/ai';
import { logger } from '../utils/logger';
import {
  buildMarketCandidates,
  scoreCandidateDeterministic,
  isEligibleForBestPick,
} from './markets.service';

interface OrtTensorLike {
  data: Float32Array | number[];
  dims: number[];
}

interface OrtInferenceSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array | number[] }>>;
  outputNames: string[];
}

interface OrtModule {
  InferenceSession: { create(path: string): Promise<OrtInferenceSession> };
  Tensor: new (type: string, data: Float32Array | number[], dims: number[]) => OrtTensorLike;
}

let ortModule: OrtModule | null | undefined;
let loadedOrtModule: OrtModule | null = null;
let session: OrtInferenceSession | null = null;
let hasWarnedFallback = false;

function warnFallbackOnce(reason: string): void {
  if (hasWarnedFallback) return;
  hasWarnedFallback = true;
  logger.warn(`AI Supervisor non disponibile, uso fallback deterministico: ${reason}`);
}

async function loadOrtModule(): Promise<OrtModule | null> {
  if (ortModule !== undefined) return ortModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    ortModule = require('onnxruntime-node') as OrtModule;
  } catch (_error) {
    ortModule = null;
  }
  return ortModule;
}

async function getSession(): Promise<OrtInferenceSession | null> {
  if (!env.aiSupervisorEnabled) return null;
  if (session) return session;

  const loadedModule = await loadOrtModule();
  loadedOrtModule = loadedModule;
  if (!loadedModule) {
    warnFallbackOnce('pacchetto opzionale onnxruntime-node non installato');
    return null;
  }

  const resolvedPath = path.resolve(process.cwd(), env.aiSupervisorModelPath);
  if (!fs.existsSync(resolvedPath)) {
    warnFallbackOnce(`modello ONNX non trovato in ${resolvedPath}`);
    return null;
  }

  try {
    session = await loadedModule.InferenceSession.create(resolvedPath);
    return session;
  } catch {
    warnFallbackOnce(`errore caricando il modello ONNX (${resolvedPath})`);
    session = null;
    return null;
  }
}

export async function evaluateCandidate(
  features: number[],
  currentSession: OrtInferenceSession,
  currentOrtModule: OrtModule
): Promise<number> {
  try {
    const tensor = new currentOrtModule.Tensor('float32', Float32Array.from(features), [1, features.length]);
    const results = await currentSession.run({ features: tensor });

    // I modelli esportati con onnxmltools da XGBClassifier producono DUE
    // output: "label" (classe discreta 0/1, non utile come punteggio
    // continuo) e "probabilities" (tensore [N, 2] con probabilita' delle
    // due classi). Va usata la probabilita' della classe "1" ("candidato
    // corretto") come score continuo. Il modello dummy di test invece ha un
    // unico output "score" gia' pronto: si usa quello come fallback quando
    // "probabilities" non e' presente, per compatibilita' con entrambi.
    const probabilitiesOutput = results['probabilities'];
    if (probabilitiesOutput?.data && probabilitiesOutput.data.length >= 2) {
      const positiveClassProbability = probabilitiesOutput.data[1];
      return typeof positiveClassProbability === 'number' && Number.isFinite(positiveClassProbability)
        ? positiveClassProbability
        : 0.5;
    }

    const output = results[currentSession.outputNames[0]] ?? Object.values(results)[0];
    const rawValue = output?.data?.[0];
    return typeof rawValue === 'number' && Number.isFinite(rawValue) ? rawValue : 0.5;
  } catch (_error) {
    return 0.5;
  }
}

export async function evaluateAllCandidates(
  prediction: Prediction,
  leagueCode: string,
  candidates: MarketCandidate[],
  dataSource: DataSource = AppDataSource
): Promise<AiSupervisorResult> {
  const fallbackAlternatives = candidates.map((candidate) => ({
    candidate,
    scoreFallback: scoreCandidateDeterministic(candidate),
  }));

  const currentSession = await getSession();
  if (!currentSession || !loadedOrtModule) {
    const alternatives: AiSupervisorCandidateResult[] = fallbackAlternatives.map((entry) => ({
      candidate: entry.candidate,
      scoreAI: entry.scoreFallback,
      scoreFallback: entry.scoreFallback,
      usedFallback: true,
    }));
    // Filtro rigido: anche in fallback, non si può mai scegliere un
    // candidato sotto la quota minima invalicabile (vedi MIN_BEST_PICK_ODDS
    // in markets.service.ts), a prescindere da quanto alto sia lo score.
    const eligible = alternatives.filter((a) => isEligibleForBestPick(a.candidate.estimatedOdds));
    const pool = eligible.length > 0 ? eligible : alternatives;
    const best = [...pool].sort((a, b) => b.scoreFallback - a.scoreFallback)[0];
    return {
      enabled: env.aiSupervisorEnabled,
      usedFallback: true,
      bestPick: best.candidate,
      scoreFallback: best.scoreFallback,
      alternatives,
    };
  }

  const featureSets = await buildCandidateFeatureSets(prediction, leagueCode, candidates, dataSource);
  const aiScores = await Promise.all(
    featureSets.map((entry) => evaluateCandidate(entry.features, currentSession, loadedOrtModule as OrtModule))
  );

  const alternatives: AiSupervisorCandidateResult[] = featureSets.map((entry, index) => ({
    candidate: entry.candidate,
    scoreAI: aiScores[index],
    scoreFallback: fallbackAlternatives[index].scoreFallback,
    usedFallback: false,
  }));
  // Stesso filtro rigido applicato alla scelta finale dell'AI: qualunque sia
  // il punteggio assegnato dal modello ONNX, un candidato sotto la quota
  // minima invalicabile non può mai vincere come bestPick.
  const eligibleAlternatives = alternatives.filter((a) => isEligibleForBestPick(a.candidate.estimatedOdds));
  const aiPool = eligibleAlternatives.length > 0 ? eligibleAlternatives : alternatives;
  const best = [...aiPool].sort((a, b) => b.scoreAI - a.scoreAI)[0];

  return {
    enabled: true,
    usedFallback: false,
    modelVersion: path.basename(env.aiSupervisorModelPath),
    bestPick: best.candidate,
    scoreAI: best.scoreAI,
    scoreFallback: best.scoreFallback,
    alternatives,
  };
}

export async function applyAiSupervisor(
  prediction: Prediction,
  leagueCode: string,
  includeDebug: boolean,
  dataSource: DataSource = AppDataSource
): Promise<Prediction> {
  if (!env.aiSupervisorEnabled) {
    return prediction;
  }

  const candidates = buildMarketCandidates(
    prediction.markets,
    prediction.estimatedOdds,
    prediction.confidence,
    prediction.dataQuality.insufficientData
  );
  const evaluation = await evaluateAllCandidates(prediction, leagueCode, candidates, dataSource);

  if (
    evaluation.bestPick.marketKey !== prediction.bestPick.marketKey ||
    evaluation.bestPick.outcomeLabel !== prediction.bestPick.outcomeLabel
  ) {
    prediction.bestPick = {
      marketKey: evaluation.bestPick.marketKey,
      marketLabel: evaluation.bestPick.marketLabel,
      outcomeLabel: evaluation.bestPick.outcomeLabel,
      probability: evaluation.bestPick.probability,
      confidence: evaluation.bestPick.confidence,
      estimatedOdds: evaluation.bestPick.estimatedOdds,
    };
  }

  if (includeDebug) {
    prediction.aiSupervisor = {
      enabled: evaluation.enabled,
      usedFallback: evaluation.usedFallback,
      modelVersion: evaluation.modelVersion,
      scoreAI: evaluation.scoreAI,
      scoreFallback: evaluation.scoreFallback,
      alternatives: evaluation.alternatives.map((alternative) => ({
        marketKey: alternative.candidate.marketKey,
        outcomeLabel: alternative.candidate.outcomeLabel,
        scoreAI: alternative.scoreAI,
        scoreFallback: alternative.scoreFallback,
        usedFallback: alternative.usedFallback,
      })),
    };
  }

  return prediction;
}

export function __resetAiSupervisorForTests(): void {
  ortModule = undefined;
  loadedOrtModule = null;
  session = null;
  hasWarnedFallback = false;
}
