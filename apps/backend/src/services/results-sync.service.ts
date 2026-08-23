/**
 * Job/scheduler per sincronizzare i risultati finali dei match gia' persistiti
 * e aggiornare le statistiche storiche di accuratezza dei mercati.
 */
import { DataSource } from 'typeorm';
import { env } from '../config/env';
import { AppDataSource } from '../db/data-source';
import {
  findMatchesPendingResultSync,
  markMatchResult,
  markMatchResultSyncGivenUp,
} from '../db/repositories/match.repository';
import { findLatestPredictionForMatch } from '../db/repositories/prediction.repository';
import { logger } from '../utils/logger';
import { updateAccuracyFromResult } from './market-stats.service';
import { providerManager } from './provider-manager';

const RESULT_SYNC_GIVE_UP_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

export async function syncPendingMatchResults(
  dataSource: DataSource = AppDataSource
): Promise<{ checked: number; updated: number; gaveUp: number }> {
  const matches = await findMatchesPendingResultSync(dataSource);
  const counters = {
    checked: matches.length,
    updated: 0,
    gaveUp: 0,
  };

  for (const match of matches) {
    try {
      const result = await providerManager.getFinishedMatchResult(match.externalId, match.leagueCode);
      if (result) {
        await markMatchResult(match.externalId, result.homeGoals, result.awayGoals, dataSource);
        counters.updated += 1;

        const latestPrediction = await findLatestPredictionForMatch(match.externalId, dataSource);
        if (latestPrediction) {
          await updateAccuracyFromResult(match.leagueCode, latestPrediction, result, dataSource);
        }
        continue;
      }

      const matchAgeMs = Date.now() - new Date(match.utcDate).getTime();
      if (matchAgeMs > RESULT_SYNC_GIVE_UP_GRACE_MS) {
        await markMatchResultSyncGivenUp(match.externalId, dataSource);
        counters.gaveUp += 1;
      }
    } catch (error) {
      logger.warn(`Errore durante la sincronizzazione del match ${match.externalId}`, error);
    }
  }

  return counters;
}

export function startResultsSyncScheduler(): NodeJS.Timeout {
  return setInterval(() => {
    syncPendingMatchResults().catch((error) => {
      logger.warn('Errore nel job di sincronizzazione risultati', error);
    });
  }, env.resultsSyncIntervalMinutes * 60 * 1000);
}
