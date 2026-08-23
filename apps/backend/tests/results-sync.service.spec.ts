import { DataSource } from 'typeorm';
import { MarketStatsEntity } from '../src/db/entities/market-stats.entity';
import { MatchEntity } from '../src/db/entities/match.entity';
import { PredictionEntity } from '../src/db/entities/prediction.entity';
import { computePrediction } from '../src/services/prediction.service';
import { persistPrediction } from '../src/services/prediction-storage.service';
import { providerManager } from '../src/services/provider-manager';
import { syncPendingMatchResults } from '../src/services/results-sync.service';
import { Match, TeamForm } from '../src/types/domain';
import { createTestDataSource, destroyTestDataSource } from './helpers/test-data-source';

function buildMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'sync-test:1',
    leagueCode: 'SA',
    utcDate: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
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
    goalsScoredAvg: 1.9,
    goalsConcededAvg: 0.8,
    ...overrides,
  };
}

function buildPrediction(match: Match) {
  const prediction = computePrediction({
    match,
    homeForm: buildForm({ teamId: match.homeTeam.id }),
    awayForm: buildForm({
      teamId: match.awayTeam.id,
      lastResults: ['L', 'D', 'L', 'W', 'L'],
      goalsScoredAvg: 1.1,
      goalsConcededAvg: 1.4,
    }),
    headToHead: { totalMatches: 5, homeWins: 3, draws: 1, awayWins: 1 },
  });

  prediction.markets.matchResult1x2.pick = {
    outcome: '1',
    label: '1 (Vittoria Casa)',
    probability: 61,
  };
  prediction.markets.doubleChance.pick = {
    outcome: '1X',
    label: 'Doppia chance 1X',
    probability: 78,
  };
  prediction.markets.overUnder.pick = {
    outcome: 'OVER_2.5',
    label: 'Over 2.5',
    probability: 66,
  };
  prediction.markets.bothTeamsToScore.pick = {
    outcome: 'GG',
    label: 'Gol (entrambe segnano)',
    probability: 58,
  };
  prediction.bestPick = {
    marketKey: 'matchResult1x2',
    marketLabel: 'Esito finale 1X2',
    outcomeLabel: '1 (Vittoria Casa)',
    probability: 61,
    confidence: 70,
    estimatedOdds: 1.8,
  };

  return prediction;
}

describe('results-sync.service', () => {
  let dataSource: DataSource;

  beforeEach(async () => {
    dataSource = await createTestDataSource();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await destroyTestDataSource(dataSource);
  });

  it('sincronizza il risultato finale, marca il match e aggiorna le statistiche storiche', async () => {
    const match = buildMatch();
    const prediction = buildPrediction(match);
    await persistPrediction(match, prediction, dataSource);

    jest
      .spyOn(providerManager, 'getFinishedMatchResult')
      .mockResolvedValue({ homeGoals: 2, awayGoals: 1 });

    const counters = await syncPendingMatchResults(dataSource);

    expect(counters).toEqual({ checked: 1, updated: 1, gaveUp: 0 });

    const savedMatch = await dataSource.getRepository(MatchEntity).findOneBy({ externalId: match.id });
    expect(savedMatch?.status).toBe('FINISHED');
    expect(savedMatch?.finalScoreHome).toBe(2);
    expect(savedMatch?.finalScoreAway).toBe(1);
    expect(savedMatch?.resultSynced).toBe(true);

    expect(await dataSource.getRepository(MarketStatsEntity).count()).toBeGreaterThan(0);

    const savedPrediction = await dataSource
      .getRepository(PredictionEntity)
      .findOne({ where: { matchExternalId: match.id }, order: { id: 'DESC' } });
    expect(savedPrediction?.bestPickVerifiedCorrect).toBe(true);
  });
});
