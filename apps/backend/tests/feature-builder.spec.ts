import { DataSource } from 'typeorm';
import {
  buildCandidateFeatureSets,
  buildMatchContextFeatures,
  toFeatureVector,
} from '../src/ai/feature-builder';
import { buildMarketCandidates } from '../src/services/markets.service';
import { computePrediction } from '../src/services/prediction.service';
import { FEATURE_COUNT, MatchContextFeatures, MarketFeatures } from '../src/types/ai';
import { Match, MarketOdds, Standing, TeamForm } from '../src/types/domain';
import { createTestDataSource, destroyTestDataSource } from './helpers/test-data-source';

function buildMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'feature-test:1',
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
    goalsScoredAvg: 1.7,
    goalsConcededAvg: 1.0,
    ...overrides,
  };
}

function buildStanding(overrides: Partial<Standing> = {}): Standing {
  return {
    teamId: 'team-1',
    position: 10,
    played: 10,
    won: 4,
    draw: 3,
    lost: 3,
    goalsFor: 12,
    goalsAgainst: 10,
    goalDifference: 2,
    points: 15,
    ...overrides,
  };
}

function buildMarketOdds(overrides: Partial<MarketOdds> = {}): MarketOdds {
  return {
    source: 'the-odds-api',
    bookmakersCount: 7,
    averageOdds: { home: 2.1, draw: 3.2, away: 3.7 },
    impliedProbabilities: { home: 0.5, draw: 0.25, away: 0.25 },
    ...overrides,
  };
}

function buildPrediction() {
  return computePrediction({
    match: buildMatch(),
    homeForm: buildForm(),
    awayForm: buildForm({ teamId: 'team-2', lastResults: ['L', 'D', 'L', 'W', 'L'], goalsScoredAvg: 1.1 }),
    headToHead: { totalMatches: 4, homeWins: 3, draws: 0, awayWins: 1 },
    homeStanding: buildStanding({ teamId: 'home-1', position: 5 }),
    awayStanding: buildStanding({ teamId: 'away-1', position: 15 }),
    leagueSize: 20,
    marketOdds: buildMarketOdds(),
  });
}

describe('feature-builder', () => {
  let dataSource: DataSource;

  beforeEach(async () => {
    dataSource = await createTestDataSource();
  });

  afterEach(async () => {
    await destroyTestDataSource(dataSource);
  });

  it('ricostruisce feature di contesto sensate dal Prediction', async () => {
    const prediction = buildPrediction();
    prediction.markets.teamToScore.home.probability = 63.2;
    prediction.markets.teamToScore.away.probability = 55.1;

    const context = await buildMatchContextFeatures(prediction);

    expect(context.expectedGoalsHome).toBeCloseTo(0.9997, 2);
    expect(context.expectedGoalsAway).toBeGreaterThan(0.7);
    expect(context.homeFormScore).toBeGreaterThan(context.awayFormScore);
    expect(context.standingsDelta).toBeCloseTo(0.5, 5);
    expect(context.headToHeadDelta).toBeCloseTo(0.5, 5);
    expect(context.marketSkew).toBeCloseTo(0.25, 5);
    expect(context.bookmakersCount).toBe(7);
    expect(context.insufficientData).toBe(0);
    expect(context.historicalMarketAccuracy).toBe(0.5);
    expect(context.historicalLeagueAccuracy).toBe(0.5);
  });

  it('costruisce il vettore feature nell’ordine documentato', () => {
    const matchContext: MatchContextFeatures = {
      expectedGoalsHome: 8,
      expectedGoalsAway: 9,
      homeFormScore: 10,
      awayFormScore: 11,
      standingsDelta: 12,
      headToHeadDelta: 13,
      marketSkew: 14,
      bookmakersCount: 15,
      insufficientData: 16,
      historicalMarketAccuracy: 17,
      historicalLeagueAccuracy: 18,
    };
    const marketFeatures: MarketFeatures = {
      probability: 1,
      confidence: 2,
      fairOdds: 3,
      oddsAttractiveness: 4,
      spreadVsComplement: 5,
      marketTypeCode: 6,
      marketComplexity: 7,
    };

    expect(toFeatureVector(matchContext, marketFeatures)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
    ]);
  });

  it('produce un set di feature per ogni candidata', async () => {
    const prediction = buildPrediction();
    const candidates = buildMarketCandidates(
      prediction.markets,
      prediction.estimatedOdds,
      prediction.confidence,
      prediction.dataQuality.insufficientData
    );

    const featureSets = await buildCandidateFeatureSets(prediction, 'SA', candidates, dataSource);

    expect(featureSets).toHaveLength(candidates.length);
    expect(featureSets.length).toBeGreaterThan(0);
    featureSets.forEach((entry, index) => {
      expect(entry.candidate).toBe(candidates[index]);
      expect(entry.features).toHaveLength(FEATURE_COUNT);
      expect(entry.features[FEATURE_COUNT - 1]).toBe(0.5);
    });
  });
});
