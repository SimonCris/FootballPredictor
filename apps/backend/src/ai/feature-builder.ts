import { DataSource } from 'typeorm';
import { AppDataSource } from '../db/data-source';
import { getHistoricalAccuracyFeatures } from '../services/market-stats.service';
import { oddsAttractiveness } from '../services/markets.service';
import { Prediction } from '../types/domain';
import {
  FEATURE_COUNT,
  FEATURE_NAMES,
  MatchContextFeatures,
  MarketCandidate,
  MarketFeatures,
} from '../types/ai';
import { computeFormScore } from '../utils/form-score';

/** Codifica numerica stabile dei tipi di mercato usata come feature categorica. */
export const MARKET_TYPE_CODES: Record<string, number> = {
  matchResult1x2: 0,
  doubleChance: 1,
  halfTimeResult: 2,
  secondHalfResult: 3,
  halfTimeFullTime: 4,
  overUnder: 5,
  bothTeamsToScore: 6,
  multigoal: 7,
  'teamToScore.home': 8,
  'teamToScore.away': 9,
  exactTotalGoals: 10,
  'combos.resultAndOverUnder': 11,
  'combos.resultAndBtts': 12,
  'combos.doubleChanceAndBtts': 13,
  'combos.multigoalAndResult': 14,
};

const NEUTRAL_HISTORICAL_ACCURACY = 0.5;

function marketTypeCode(marketKey: string): number {
  return MARKET_TYPE_CODES[marketKey] ?? 0;
}

/**
 * Inverte la formula di Poisson P(segna almeno un gol) = 1 - e^(-xG) per
 * recuperare una stima degli xG a partire dalla probabilita' del mercato
 * "Squadra segna". Clampa a un minimo > 0 per evitare instabilita' numeriche.
 */
function impliedExpectedGoals(scoreProbabilityPercent: number): number {
  const clampedProbability = Math.min(Math.max(scoreProbabilityPercent, 0), 99.95);
  return Math.max(0.05, -Math.log(1 - clampedProbability / 100));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export async function buildMatchContextFeatures(
  prediction: Prediction,
  historicalFeatures?: {
    historicalMarketAccuracy?: number;
    historicalLeagueAccuracy?: number;
  }
): Promise<MatchContextFeatures> {
  const homePosition = prediction.stats.standings?.home?.position;
  const awayPosition = prediction.stats.standings?.away?.position;
  const standingsDelta =
    homePosition && awayPosition ? clamp((awayPosition - homePosition) / 20, -1, 1) : 0;

  const totalHeadToHeadMatches = prediction.stats.headToHead.totalMatches;
  const headToHeadDelta =
    totalHeadToHeadMatches > 0
      ? clamp(
          (prediction.stats.headToHead.homeWins - prediction.stats.headToHead.awayWins) /
            totalHeadToHeadMatches,
          -1,
          1
        )
      : 0;

  const marketOdds = prediction.stats.marketOdds;
  const marketSkew = marketOdds
    ? clamp(
        (Math.max(
          marketOdds.impliedProbabilities.home,
          marketOdds.impliedProbabilities.draw,
          marketOdds.impliedProbabilities.away
        ) -
          1 / 3) /
          (2 / 3),
        0,
        1
      )
    : 0;

  return {
    expectedGoalsHome: impliedExpectedGoals(prediction.markets.teamToScore.home.probability),
    expectedGoalsAway: impliedExpectedGoals(prediction.markets.teamToScore.away.probability),
    homeFormScore: computeFormScore(prediction.stats.homeForm.lastResults),
    awayFormScore: computeFormScore(prediction.stats.awayForm.lastResults),
    standingsDelta,
    headToHeadDelta,
    marketSkew,
    bookmakersCount: marketOdds?.bookmakersCount ?? 0,
    insufficientData: prediction.dataQuality.insufficientData ? 1 : 0,
    historicalMarketAccuracy:
      historicalFeatures?.historicalMarketAccuracy ?? NEUTRAL_HISTORICAL_ACCURACY,
    historicalLeagueAccuracy:
      historicalFeatures?.historicalLeagueAccuracy ?? NEUTRAL_HISTORICAL_ACCURACY,
  };
}

export function buildMarketFeatures(candidate: MarketCandidate): MarketFeatures {
  return {
    probability: candidate.probability,
    confidence: candidate.confidence,
    fairOdds: candidate.estimatedOdds,
    oddsAttractiveness: oddsAttractiveness(candidate.estimatedOdds),
    spreadVsComplement: (candidate.probability - (100 - candidate.probability)) / 100,
    marketTypeCode: marketTypeCode(candidate.marketKey),
    marketComplexity: candidate.isCombo ? 2 : 1,
  };
}

export function toFeatureVector(
  matchContext: MatchContextFeatures,
  marketFeatures: MarketFeatures
): number[] {
  const vector = [
    marketFeatures.probability,
    marketFeatures.confidence,
    marketFeatures.fairOdds,
    marketFeatures.oddsAttractiveness,
    marketFeatures.spreadVsComplement,
    marketFeatures.marketTypeCode,
    marketFeatures.marketComplexity,
    matchContext.expectedGoalsHome,
    matchContext.expectedGoalsAway,
    matchContext.homeFormScore,
    matchContext.awayFormScore,
    matchContext.standingsDelta,
    matchContext.headToHeadDelta,
    matchContext.marketSkew,
    matchContext.bookmakersCount,
    matchContext.insufficientData,
    matchContext.historicalMarketAccuracy,
    matchContext.historicalLeagueAccuracy,
  ];

  if (vector.length !== FEATURE_COUNT || vector.length !== FEATURE_NAMES.length) {
    throw new Error('Feature vector AI Supervisor con lunghezza non valida');
  }

  return vector;
}

export async function buildCandidateFeatureSets(
  prediction: Prediction,
  leagueCode: string,
  candidates: MarketCandidate[],
  dataSource: DataSource = AppDataSource
): Promise<Array<{ candidate: MarketCandidate; features: number[] }>> {
  const accuracyCache = new Map<string, { marketAccuracy: number; leagueAccuracy: number }>();

  return Promise.all(
    candidates.map(async (candidate) => {
      let cachedAccuracy = accuracyCache.get(candidate.marketKey);
      if (!cachedAccuracy) {
        cachedAccuracy = await getHistoricalAccuracyFeatures(candidate.marketKey, leagueCode, dataSource);
        accuracyCache.set(candidate.marketKey, cachedAccuracy);
      }

      const matchContext = await buildMatchContextFeatures(prediction, {
        historicalMarketAccuracy: cachedAccuracy.marketAccuracy,
        historicalLeagueAccuracy: cachedAccuracy.leagueAccuracy,
      });

      return {
        candidate,
        features: toFeatureVector(matchContext, buildMarketFeatures(candidate)),
      };
    })
  );
}
