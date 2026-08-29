/**
 * Repository fail-safe: ogni funzione prova a usare SQLite ma non propaga mai
 * errori al chiamante. In caso di problema logga un warning e ritorna un
 * valore neutro, cosi' la persistenza non puo' rompere le request HTTP.
 */
import { DataSource } from 'typeorm';
import { BestPick, Prediction, PredictionMarkets } from '../../types/domain';
import { logger } from '../../utils/logger';
import { AppDataSource, ensureOperationalDataSource } from '../data-source';
import { PredictionEntity } from '../entities/prediction.entity';

interface PredictionSnapshotInput {
  matchExternalId: string;
  markets: PredictionMarkets;
  bestPick: BestPick;
  bestPickFromAi: boolean;
  aiModelVersion?: string;
  /** Vedi commento su `PredictionEntity.fullPredictionSnapshot`: usato per il training reale futuro. */
  fullPrediction?: Prediction;
}

export async function savePredictionSnapshot(
  input: PredictionSnapshotInput,
  dataSource: DataSource = AppDataSource
): Promise<number> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    const repository = activeDataSource.getRepository(PredictionEntity);
    const entity = repository.create({
      matchExternalId: input.matchExternalId,
      marketsSnapshot: input.markets,
      bestPickMarketKey: input.bestPick.marketKey,
      bestPickOutcomeLabel: input.bestPick.outcomeLabel,
      bestPickProbability: input.bestPick.probability,
      bestPickConfidence: input.bestPick.confidence,
      bestPickEstimatedOdds: input.bestPick.estimatedOdds,
      bestPickFromAi: input.bestPickFromAi,
      aiModelVersion: input.aiModelVersion,
      fullPredictionSnapshot: input.fullPrediction,
    });
    const saved = await repository.save(entity);
    return saved.id;
  } catch (error) {
    logger.warn(`Impossibile salvare lo snapshot del pronostico per ${input.matchExternalId}`, error);
    return 0;
  }
}

export async function findLatestPredictionForMatch(
  matchExternalId: string,
  dataSource: DataSource = AppDataSource
): Promise<PredictionEntity | null> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    return activeDataSource.getRepository(PredictionEntity).findOne({
      where: { matchExternalId },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
  } catch (error) {
    logger.warn(`Impossibile leggere l'ultimo pronostico per ${matchExternalId}`, error);
    return null;
  }
}

export async function markPredictionVerified(
  id: number,
  correct: boolean,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    await activeDataSource.getRepository(PredictionEntity).update(
      { id },
      { bestPickVerifiedCorrect: correct }
    );
  } catch (error) {
    logger.warn(`Impossibile aggiornare la verifica del pronostico ${id}`, error);
  }
}
