import {
  __resetAiSupervisorForTests,
  applyAiSupervisor,
  evaluateAllCandidates,
} from '../src/services/ai-supervisor.service';
import {
  buildMarketCandidates,
  scoreCandidateDeterministic,
  isEligibleForBestPick,
} from '../src/services/markets.service';
import { computePrediction } from '../src/services/prediction.service';
import { env } from '../src/config/env';
import { Match, TeamForm } from '../src/types/domain';

function buildMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'ai-test:1',
    leagueCode: 'SA',
    utcDate: new Date().toISOString(),
    status: 'SCHEDULED',
    homeTeam: { id: 'home-1', name: 'Home FC' },
    awayTeam: { id: 'away-1', name: 'Away FC' },
    source: 'test',
    ...overrides,
  };
}

function buildForm(overrides: Partial<TeamForm> = {}): TeamForm {
  return {
    teamId: 'team-1',
    lastResults: ['W', 'W', 'D', 'W', 'L'],
    goalsScoredAvg: 1.5,
    goalsConcededAvg: 1.0,
    ...overrides,
  };
}

function buildPrediction() {
  return computePrediction({
    match: buildMatch(),
    homeForm: buildForm(),
    awayForm: buildForm({ teamId: 'team-2', lastResults: ['L', 'D', 'L', 'W', 'L'] }),
    headToHead: { totalMatches: 0, homeWins: 0, draws: 0, awayWins: 0 },
  });
}

describe('ai-supervisor.service', () => {
  const originalEnabled = env.aiSupervisorEnabled;
  const originalModelPath = env.aiSupervisorModelPath;

  beforeEach(() => {
    env.aiSupervisorEnabled = originalEnabled;
    env.aiSupervisorModelPath = originalModelPath;
    __resetAiSupervisorForTests();
  });

  afterEach(() => {
    env.aiSupervisorEnabled = originalEnabled;
    env.aiSupervisorModelPath = originalModelPath;
    __resetAiSupervisorForTests();
  });

  it('quando disabilitato restituisce il Prediction invariato', async () => {
    env.aiSupervisorEnabled = false;
    const prediction = buildPrediction();
    const originalBestPick = prediction.bestPick;

    const result = await applyAiSupervisor(prediction, 'SA', false);

    expect(result).toBe(prediction);
    expect(result.bestPick).toBe(originalBestPick);
    expect(result.aiSupervisor).toBeUndefined();
  });

  it('in fallback sceglie la candidata con score deterministico più alto tra quelle a quota >= soglia minima', async () => {
    env.aiSupervisorEnabled = true;
    env.aiSupervisorModelPath = 'models\\missing-test-model.onnx';
    const prediction = buildPrediction();
    const candidates = buildMarketCandidates(
      prediction.markets,
      prediction.estimatedOdds,
      prediction.confidence,
      prediction.dataQuality.insufficientData
    );

    const result = await evaluateAllCandidates(prediction, 'SA', candidates);

    const eligibleCandidates = candidates.filter((c) => isEligibleForBestPick(c.estimatedOdds));
    const pool = eligibleCandidates.length > 0 ? eligibleCandidates : candidates;
    const expectedBest = [...pool]
      .sort((a, b) => scoreCandidateDeterministic(b) - scoreCandidateDeterministic(a))[0];

    expect(result.enabled).toBe(true);
    expect(result.usedFallback).toBe(true);
    expect(result.bestPick).toEqual(expectedBest);
    expect(result.bestPick.estimatedOdds).toBeGreaterThanOrEqual(1.15);
    expect(result.scoreFallback).toBeCloseTo(scoreCandidateDeterministic(expectedBest), 10);
    expect(result.alternatives).toHaveLength(candidates.length);
    result.alternatives.forEach((alternative) => {
      expect(alternative.usedFallback).toBe(true);
      expect(alternative.scoreAI).toBeCloseTo(alternative.scoreFallback, 10);
    });
  });

  it('non sceglie mai come bestPick un candidato sotto la quota minima invalicabile, anche se il suo score è il più alto', async () => {
    env.aiSupervisorEnabled = true;
    env.aiSupervisorModelPath = 'models\\missing-test-model.onnx';
    const prediction = buildPrediction();
    const candidates = buildMarketCandidates(
      prediction.markets,
      prediction.estimatedOdds,
      prediction.confidence,
      prediction.dataQuality.insufficientData
    );

    // Simula il caso reale segnalato: un mercato "banale" (quota vicina a
    // 1.00) con probabilità altissima ma score comunque il più alto di
    // tutti, per garantire che il filtro lo escluda sempre dal bestPick.
    const banalCandidate = {
      marketKey: 'overUnder',
      marketLabel: 'Under/Over',
      outcomeLabel: 'Over 0.5',
      probability: 95.9,
      confidence: 26.6,
      estimatedOdds: 1.01,
      isCombo: false,
    };
    const inflatedCandidates = [
      ...candidates,
      { ...banalCandidate, confidence: 100 }, // score artificialmente massimizzato
    ];

    const result = await evaluateAllCandidates(prediction, 'SA', inflatedCandidates);

    expect(result.bestPick.estimatedOdds).toBeGreaterThanOrEqual(1.15);
    expect(result.bestPick.outcomeLabel).not.toBe('Over 0.5');
  });
});
