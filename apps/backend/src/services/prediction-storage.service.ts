/**
 * Persiste in modo fail-safe gli snapshot storici dei pronostici generati.
 */
import { DataSource } from 'typeorm';
import { Match, Prediction } from '../types/domain';
import { AppDataSource } from '../db/data-source';
import { savePredictionSnapshot } from '../db/repositories/prediction.repository';
import { logger } from '../utils/logger';
import { persistMatchAndTeams } from './match-storage.service';

export async function persistPrediction(
  match: Match,
  prediction: Prediction,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    await persistMatchAndTeams(match, dataSource);
    await savePredictionSnapshot(
      {
        matchExternalId: match.id,
        markets: prediction.markets,
        bestPick: prediction.bestPick,
        bestPickFromAi: prediction.aiSupervisor ? !prediction.aiSupervisor.usedFallback : false,
        aiModelVersion: prediction.aiSupervisor?.modelVersion,
        // Snapshot completo per poter ricostruire in futuro TUTTE le feature
        // (non solo quelle del bestPick) e generare dataset di training reali.
        fullPrediction: prediction,
      },
      dataSource
    );
  } catch (error) {
    logger.warn(`Impossibile persistere il pronostico per ${match.id}`, error);
  }
}
