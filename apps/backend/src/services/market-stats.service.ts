/**
 * Servizi per verificare i mercati sui risultati reali e ricavarne feature
 * storiche riutilizzabili dall'AI Supervisor con fallback neutro in cold start.
 */
import { DataSource } from 'typeorm';
import { AppDataSource } from '../db/data-source';
import { PredictionEntity } from '../db/entities/prediction.entity';
import { findMatchByExternalId } from '../db/repositories/match.repository';
import { getMarketAccuracy, recordMarketOutcome } from '../db/repositories/market-stats.repository';
import { markPredictionVerified } from '../db/repositories/prediction.repository';
import { recordTeamMarketOutcome } from '../db/repositories/team-market-stats.repository';
import { PredictionMarkets } from '../types/domain';
import { logger } from '../utils/logger';

const NEUTRAL_ACCURACY = 0.5;

export interface ActualOutcome {
  homeGoals: number;
  awayGoals: number;
}

function normalizeResultOutcome(value: string): '1' | 'X' | '2' | null {
  const match = value.match(/^[1X2]/);
  return match ? (match[0] as '1' | 'X' | '2') : null;
}

function normalizeDoubleChanceOutcome(value: string): '1X' | 'X2' | '12' | null {
  const match = value.match(/(1X|X2|12)/);
  return match ? (match[1] as '1X' | 'X2' | '12') : null;
}

function isMatchResultCorrect(pickOutcome: string, homeGoals: number, awayGoals: number): boolean {
  if (pickOutcome === '1') return homeGoals > awayGoals;
  if (pickOutcome === 'X') return homeGoals === awayGoals;
  if (pickOutcome === '2') return awayGoals > homeGoals;
  return false;
}

function isDoubleChanceCorrect(pickOutcome: string, homeGoals: number, awayGoals: number): boolean {
  const result = homeGoals > awayGoals ? '1' : homeGoals === awayGoals ? 'X' : '2';
  return pickOutcome.includes(result);
}

function isOverUnderCorrect(pickLabel: string, totalGoals: number): boolean | null {
  const match = pickLabel.match(/([0-9]+(?:\.[0-9]+)?)/);
  if (!match) return null;
  const line = Number(match[1]);
  if (!Number.isFinite(line)) return null;
  if (/over/i.test(pickLabel)) return totalGoals > line;
  if (/under/i.test(pickLabel)) return totalGoals < line;
  return null;
}

function isBothTeamsToScoreCorrect(pickLabel: string, homeGoals: number, awayGoals: number): boolean | null {
  const bothScore = homeGoals > 0 && awayGoals > 0;
  if (pickLabel === 'Gol (entrambe segnano)' || pickLabel === 'GG') return bothScore;
  if (pickLabel === 'No Gol' || pickLabel === 'NG') return !bothScore;
  return null;
}

function isMultigoalCorrect(pickLabel: string, totalGoals: number): boolean | null {
  const match = pickLabel.match(/(\d+)\s*-\s*(\d+)/);
  if (!match) return null;
  const min = Number(match[1]);
  const max = Number(match[2]);
  return totalGoals >= min && totalGoals <= max;
}

function isTeamToScoreCorrect(marketKey: string, homeGoals: number, awayGoals: number): boolean | null {
  if (marketKey === 'teamToScore.home') return homeGoals > 0;
  if (marketKey === 'teamToScore.away') return awayGoals > 0;
  return null;
}

function isExactTotalGoalsCorrect(pickLabel: string, totalGoals: number): boolean | null {
  if (pickLabel === '6+') return totalGoals >= 6;
  if (!/^\d+$/.test(pickLabel)) return null;
  return totalGoals === Number(pickLabel);
}

function evaluateComboResultAndOverUnder(label: string, homeGoals: number, awayGoals: number): boolean | null {
  const parts = label.split(' + ');
  if (parts.length !== 2) return null;
  const outcome = normalizeResultOutcome(parts[0]);
  const overUnderCorrect = isOverUnderCorrect(parts[1], homeGoals + awayGoals);
  if (!outcome || overUnderCorrect === null) return null;
  return isMatchResultCorrect(outcome, homeGoals, awayGoals) && overUnderCorrect;
}

function evaluateComboResultAndBtts(label: string, homeGoals: number, awayGoals: number): boolean | null {
  const parts = label.split(' + ');
  if (parts.length !== 2) return null;
  const outcome = normalizeResultOutcome(parts[0]);
  const bttsCorrect = isBothTeamsToScoreCorrect(parts[1], homeGoals, awayGoals);
  if (!outcome || bttsCorrect === null) return null;
  return isMatchResultCorrect(outcome, homeGoals, awayGoals) && bttsCorrect;
}

function evaluateComboDoubleChanceAndBtts(label: string, homeGoals: number, awayGoals: number): boolean | null {
  const parts = label.split(' + ');
  if (parts.length !== 2) return null;
  const outcome = normalizeDoubleChanceOutcome(parts[0]);
  const bttsCorrect = isBothTeamsToScoreCorrect(parts[1], homeGoals, awayGoals);
  if (!outcome || bttsCorrect === null) return null;
  return isDoubleChanceCorrect(outcome, homeGoals, awayGoals) && bttsCorrect;
}

function evaluateComboMultigoalAndResult(label: string, homeGoals: number, awayGoals: number): boolean | null {
  const match = label.match(/^([1X2]) \+ Multigol (\d+\s*-\s*\d+)$/);
  if (!match) return null;
  const resultCorrect = isMatchResultCorrect(match[1], homeGoals, awayGoals);
  const multigoalCorrect = isMultigoalCorrect(match[2], homeGoals + awayGoals);
  return multigoalCorrect === null ? null : resultCorrect && multigoalCorrect;
}

export function evaluateMarketOutcome(
  marketKey: string,
  outcomeLabel: string,
  markets: PredictionMarkets,
  actualOutcome: ActualOutcome
): boolean | null {
  const { homeGoals, awayGoals } = actualOutcome;
  const totalGoals = homeGoals + awayGoals;

  switch (marketKey) {
    case 'matchResult1x2': {
      const outcome = normalizeResultOutcome(outcomeLabel) ?? markets.matchResult1x2.pick.outcome;
      return outcome ? isMatchResultCorrect(outcome, homeGoals, awayGoals) : null;
    }
    case 'doubleChance': {
      const outcome = normalizeDoubleChanceOutcome(outcomeLabel) ??
        normalizeDoubleChanceOutcome(markets.doubleChance.pick.outcome);
      return outcome ? isDoubleChanceCorrect(outcome, homeGoals, awayGoals) : null;
    }
    case 'overUnder':
      return isOverUnderCorrect(outcomeLabel, totalGoals);
    case 'bothTeamsToScore':
      return isBothTeamsToScoreCorrect(outcomeLabel, homeGoals, awayGoals);
    case 'multigoal':
      return isMultigoalCorrect(outcomeLabel, totalGoals);
    case 'teamToScore.home':
    case 'teamToScore.away':
      return isTeamToScoreCorrect(marketKey, homeGoals, awayGoals);
    case 'exactTotalGoals':
      return isExactTotalGoalsCorrect(outcomeLabel, totalGoals);
    case 'combos.resultAndOverUnder':
      return evaluateComboResultAndOverUnder(outcomeLabel, homeGoals, awayGoals);
    case 'combos.resultAndBtts':
      return evaluateComboResultAndBtts(outcomeLabel, homeGoals, awayGoals);
    case 'combos.doubleChanceAndBtts':
      return evaluateComboDoubleChanceAndBtts(outcomeLabel, homeGoals, awayGoals);
    case 'combos.multigoalAndResult':
      return evaluateComboMultigoalAndResult(outcomeLabel, homeGoals, awayGoals);
    default:
      return null;
  }
}

export async function updateAccuracyFromResult(
  leagueCode: string,
  predictionEntity: PredictionEntity,
  actualOutcome: ActualOutcome,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const markets = predictionEntity.marketsSnapshot as PredictionMarkets;
    const verifiableChecks = new Map<string, boolean>();

    const pushCheck = (marketKey: string, outcomeLabel: string) => {
      const correct = evaluateMarketOutcome(marketKey, outcomeLabel, markets, actualOutcome);
      if (correct !== null) {
        verifiableChecks.set(marketKey, correct);
      }
      return correct;
    };

    pushCheck('matchResult1x2', markets.matchResult1x2.pick.label);
    pushCheck('doubleChance', markets.doubleChance.pick.label);
    pushCheck('overUnder', markets.overUnder.pick.label);
    pushCheck('bothTeamsToScore', markets.bothTeamsToScore.pick.label);
    const bestPickCorrect = pushCheck(
      predictionEntity.bestPickMarketKey,
      predictionEntity.bestPickOutcomeLabel
    );

    const match = await findMatchByExternalId(predictionEntity.matchExternalId, dataSource);

    for (const [marketKey, correct] of verifiableChecks) {
      await recordMarketOutcome(marketKey, leagueCode, correct, dataSource);
      if (match) {
        await recordTeamMarketOutcome(marketKey, match.homeTeamExternalId, correct, dataSource);
        await recordTeamMarketOutcome(marketKey, match.awayTeamExternalId, correct, dataSource);
      }
    }

    if (bestPickCorrect !== null) {
      await markPredictionVerified(predictionEntity.id, bestPickCorrect, dataSource);
    }
  } catch (error) {
    logger.warn(`Impossibile aggiornare le statistiche storiche per ${predictionEntity.matchExternalId}`, error);
  }
}

export async function getHistoricalAccuracyFeatures(
  marketKey: string,
  leagueCode: string,
  dataSource: DataSource = AppDataSource
): Promise<{ marketAccuracy: number; leagueAccuracy: number }> {
  const [overallAccuracy, specificLeagueAccuracy] = await Promise.all([
    getMarketAccuracy(marketKey, undefined, dataSource),
    getMarketAccuracy(marketKey, leagueCode, dataSource),
  ]);

  return {
    marketAccuracy: overallAccuracy ?? NEUTRAL_ACCURACY,
    leagueAccuracy: specificLeagueAccuracy ?? NEUTRAL_ACCURACY,
  };
}
