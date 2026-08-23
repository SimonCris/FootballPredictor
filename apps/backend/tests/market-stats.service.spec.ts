import { DataSource } from 'typeorm';
import { MarketStatsEntity } from '../src/db/entities/market-stats.entity';
import { findLatestPredictionForMatch } from '../src/db/repositories/prediction.repository';
import { computePrediction } from '../src/services/prediction.service';
import {
  getHistoricalAccuracyFeatures,
  updateAccuracyFromResult,
} from '../src/services/market-stats.service';
import { persistPrediction } from '../src/services/prediction-storage.service';
import { Match, TeamForm } from '../src/types/domain';
import { createTestDataSource, destroyTestDataSource } from './helpers/test-data-source';

function buildMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'stats-test:1',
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

describe('market-stats.service', () => {
  let dataSource: DataSource;

  beforeEach(async () => {
    dataSource = await createTestDataSource();
  });

  afterEach(async () => {
    await destroyTestDataSource(dataSource);
  });

  it('usa fallback neutro 0.5 quando non esiste ancora storico', async () => {
    const features = await getHistoricalAccuracyFeatures('matchResult1x2', 'SA', dataSource);
    expect(features).toEqual({ marketAccuracy: 0.5, leagueAccuracy: 0.5 });
  });

  it('aggiorna hit/miss e accuratezza dai risultati reali senza duplicare il bestPick sullo stesso mercato', async () => {
    const match = buildMatch();
    const prediction = buildPrediction(match);
    await persistPrediction(match, prediction, dataSource);

    const savedPrediction = await findLatestPredictionForMatch(match.id, dataSource);
    expect(savedPrediction).not.toBeNull();

    await updateAccuracyFromResult('SA', savedPrediction!, { homeGoals: 2, awayGoals: 1 }, dataSource);

    const marketStats = await dataSource.getRepository(MarketStatsEntity).find({ order: { marketKey: 'ASC' } });
    expect(marketStats).toHaveLength(4);
    marketStats.forEach((row) => {
      expect(row.hitCount).toBe(1);
      expect(row.missCount).toBe(0);
      expect(row.accuracy).toBe(1);
    });

    const features = await getHistoricalAccuracyFeatures('matchResult1x2', 'SA', dataSource);
    expect(features).toEqual({ marketAccuracy: 1, leagueAccuracy: 1 });

    const refreshedPrediction = await findLatestPredictionForMatch(match.id, dataSource);
    expect(refreshedPrediction?.bestPickVerifiedCorrect).toBe(true);
  });
});
