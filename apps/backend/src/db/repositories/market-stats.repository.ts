/**
 * Repository fail-safe: ogni funzione prova a usare SQLite ma non propaga mai
 * errori al chiamante. In caso di problema logga un warning e ritorna un
 * valore neutro, cosi' la persistenza non puo' rompere le request HTTP.
 */
import { DataSource } from 'typeorm';
import { logger } from '../../utils/logger';
import { AppDataSource, ensureOperationalDataSource } from '../data-source';
import { MarketStatsEntity } from '../entities/market-stats.entity';

function computeAccuracy(hitCount: number, missCount: number): number {
  const total = hitCount + missCount;
  return total > 0 ? hitCount / total : 0;
}

export async function recordMarketOutcome(
  marketKey: string,
  leagueCode: string,
  correct: boolean,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    const repository = activeDataSource.getRepository(MarketStatsEntity);
    const existing = await repository.findOneBy({ marketKey, leagueCode });

    const hitCount = (existing?.hitCount ?? 0) + (correct ? 1 : 0);
    const missCount = (existing?.missCount ?? 0) + (correct ? 0 : 1);

    await repository.save(
      repository.create({
        id: existing?.id,
        marketKey,
        leagueCode,
        hitCount,
        missCount,
        accuracy: computeAccuracy(hitCount, missCount),
      })
    );
  } catch (error) {
    logger.warn(`Impossibile aggiornare le statistiche del mercato ${marketKey}/${leagueCode}`, error);
  }
}

export async function getMarketAccuracy(
  marketKey: string,
  leagueCode?: string,
  dataSource: DataSource = AppDataSource
): Promise<number | null> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    const repository = activeDataSource.getRepository(MarketStatsEntity);

    if (leagueCode) {
      const row = await repository.findOneBy({ marketKey, leagueCode });
      return row ? row.accuracy : null;
    }

    const rows = await repository.findBy({ marketKey });
    if (rows.length === 0) return null;

    const hitCount = rows.reduce((sum, row) => sum + row.hitCount, 0);
    const missCount = rows.reduce((sum, row) => sum + row.missCount, 0);
    const total = hitCount + missCount;
    return total > 0 ? hitCount / total : null;
  } catch (error) {
    logger.warn(`Impossibile leggere l'accuratezza del mercato ${marketKey}`, error);
    return null;
  }
}
