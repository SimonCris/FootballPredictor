/**
 * Repository fail-safe: ogni funzione prova a usare SQLite ma non propaga mai
 * errori al chiamante. In caso di problema logga un warning e ritorna un
 * valore neutro, cosi' la persistenza non puo' rompere le request HTTP.
 */
import { DataSource } from 'typeorm';
import { logger } from '../../utils/logger';
import { AppDataSource, ensureOperationalDataSource } from '../data-source';
import { TeamMarketStatsEntity } from '../entities/team-market-stats.entity';

function computeAccuracy(hitCount: number, missCount: number): number {
  const total = hitCount + missCount;
  return total > 0 ? hitCount / total : 0;
}

export async function recordTeamMarketOutcome(
  marketKey: string,
  teamExternalId: string,
  correct: boolean,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    const repository = activeDataSource.getRepository(TeamMarketStatsEntity);
    const existing = await repository.findOneBy({ marketKey, teamExternalId });

    const hitCount = (existing?.hitCount ?? 0) + (correct ? 1 : 0);
    const missCount = (existing?.missCount ?? 0) + (correct ? 0 : 1);

    await repository.save(
      repository.create({
        id: existing?.id,
        marketKey,
        teamExternalId,
        hitCount,
        missCount,
        accuracy: computeAccuracy(hitCount, missCount),
      })
    );
  } catch (error) {
    logger.warn(
      `Impossibile aggiornare le statistiche del mercato ${marketKey} per la squadra ${teamExternalId}`,
      error
    );
  }
}

export async function getTeamMarketAccuracy(
  marketKey: string,
  teamExternalId: string,
  dataSource: DataSource = AppDataSource
): Promise<number | null> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    const row = await activeDataSource
      .getRepository(TeamMarketStatsEntity)
      .findOneBy({ marketKey, teamExternalId });
    return row ? row.accuracy : null;
  } catch (error) {
    logger.warn(
      `Impossibile leggere l'accuratezza del mercato ${marketKey} per la squadra ${teamExternalId}`,
      error
    );
    return null;
  }
}
