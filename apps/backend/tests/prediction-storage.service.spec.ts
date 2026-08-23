import { DataSource } from 'typeorm';
import { MatchEntity } from '../src/db/entities/match.entity';
import { PredictionEntity } from '../src/db/entities/prediction.entity';
import { TeamEntity } from '../src/db/entities/team.entity';
import { computePrediction } from '../src/services/prediction.service';
import { persistPrediction } from '../src/services/prediction-storage.service';
import { Match, TeamForm } from '../src/types/domain';
import { createTestDataSource, destroyTestDataSource } from './helpers/test-data-source';

function buildMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'persist-test:1',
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
    lastResults: ['W', 'D', 'W', 'L', 'W'],
    goalsScoredAvg: 1.6,
    goalsConcededAvg: 1.0,
    ...overrides,
  };
}

function buildPrediction(match: Match) {
  return computePrediction({
    match,
    homeForm: buildForm({ teamId: match.homeTeam.id }),
    awayForm: buildForm({ teamId: match.awayTeam.id, lastResults: ['L', 'D', 'L', 'W', 'L'], goalsScoredAvg: 1.0 }),
    headToHead: { totalMatches: 3, homeWins: 2, draws: 0, awayWins: 1 },
  });
}

describe('prediction-storage.service', () => {
  let dataSource: DataSource;

  beforeEach(async () => {
    dataSource = await createTestDataSource();
  });

  afterEach(async () => {
    await destroyTestDataSource(dataSource);
  });

  it('upserta match/squadre ma mantiene append-only gli snapshot dei pronostici', async () => {
    const match = buildMatch();
    const prediction = buildPrediction(match);

    await persistPrediction(match, prediction, dataSource);
    await persistPrediction(match, prediction, dataSource);

    expect(await dataSource.getRepository(TeamEntity).count()).toBe(2);
    expect(await dataSource.getRepository(MatchEntity).count()).toBe(1);
    expect(await dataSource.getRepository(PredictionEntity).count()).toBe(2);
  });
});
