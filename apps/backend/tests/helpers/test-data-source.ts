import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { MarketStatsEntity } from '../../src/db/entities/market-stats.entity';
import { MatchEntity } from '../../src/db/entities/match.entity';
import { PredictionEntity } from '../../src/db/entities/prediction.entity';
import { TeamEntity } from '../../src/db/entities/team.entity';
import { TeamMarketStatsEntity } from '../../src/db/entities/team-market-stats.entity';

export async function createTestDataSource(): Promise<DataSource> {
  const dataSource = new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    synchronize: true,
    entities: [TeamEntity, MatchEntity, PredictionEntity, MarketStatsEntity, TeamMarketStatsEntity],
  });
  await dataSource.initialize();
  return dataSource;
}

export async function destroyTestDataSource(dataSource: DataSource): Promise<void> {
  if (dataSource.isInitialized) {
    await dataSource.destroy();
  }
}
