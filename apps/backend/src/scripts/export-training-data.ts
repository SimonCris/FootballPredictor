/**
 * Esporta un dataset di training REALE per l'AI Supervisor a partire dalle
 * partite gia' sincronizzate con il risultato finale reale (predictor.db).
 *
 * Per ogni match con `resultSynced = true` e uno score finale noto, recupera
 * l'ultima `PredictionEntity` salvata (con `fullPredictionSnapshot`),
 * ricostruisce ESATTAMENTE gli stessi candidati/feature usati a runtime
 * dall'AI Supervisor (`buildMarketCandidates` + `buildCandidateFeatureSets`,
 * le stesse funzioni usate in produzione: garanzia di parita' feature) e
 * calcola l'etichetta (0/1, "candidato corretto?") con l'oracolo di verita'
 * gia' usato per l'accuracy storica (`evaluateMarketOutcome`).
 *
 * Righe con etichetta non calcolabile (es. mercati HT/ST, non verificabili
 * con i soli dati full-time forniti dai provider gratuiti) vengono escluse.
 *
 * Uso (da eseguire in apps/backend, dopo `npm run build`):
 *   node dist/scripts/export-training-data.js --output ../../ai_training/training_data.csv
 *
 * NOTA: personalizzare `--output` se si desidera un percorso diverso. Il
 * dataset risultante e' l'input atteso da `ai_training/train_bestpick_model.py`.
 */
import fs from 'fs';
import path from 'path';
import { buildCandidateFeatureSets } from '../ai/feature-builder';
import { ensureDataSourceInitialized, AppDataSource, closeDataSource } from '../db/data-source';
import { MatchEntity } from '../db/entities/match.entity';
import { PredictionEntity } from '../db/entities/prediction.entity';
import { evaluateMarketOutcome } from '../services/market-stats.service';
import { buildMarketCandidates } from '../services/markets.service';
import { FEATURE_NAMES } from '../types/ai';
import { logger } from '../utils/logger';

function parseOutputPath(): string {
  const flagIndex = process.argv.indexOf('--output');
  const rawValue = flagIndex >= 0 ? process.argv[flagIndex + 1] : undefined;
  const defaultPath = path.resolve(process.cwd(), '../../ai_training/training_data.csv');
  return rawValue ? path.resolve(process.cwd(), rawValue) : defaultPath;
}

async function main(): Promise<void> {
  const outputPath = parseOutputPath();

  await ensureDataSourceInitialized();
  const matchRepository = AppDataSource.getRepository(MatchEntity);
  const predictionRepository = AppDataSource.getRepository(PredictionEntity);

  const syncedMatches = await matchRepository.find({ where: { resultSynced: true } });

  const csvRows: string[] = [[...FEATURE_NAMES, 'outcome'].join(',')];
  let exportedRows = 0;
  let skippedMatches = 0;
  let matchesUsed = 0;

  for (const match of syncedMatches) {
    if (match.finalScoreHome == null || match.finalScoreAway == null) {
      skippedMatches += 1;
      continue;
    }

    // Prende l'ultimo pronostico salvato per il match (il piu' recente, in
    // caso siano state fatte piu' richieste prima della conclusione della partita).
    const prediction = await predictionRepository.findOne({
      where: { matchExternalId: match.externalId },
      order: { createdAt: 'DESC', id: 'DESC' },
    });

    if (!prediction?.fullPredictionSnapshot) {
      // Righe salvate prima dell'introduzione di `fullPredictionSnapshot`, o
      // per cui il salvataggio non e' andato a buon fine: non riutilizzabili
      // per il training reale (mancano i dati di contesto partita).
      skippedMatches += 1;
      continue;
    }

    const fullPrediction = prediction.fullPredictionSnapshot;
    const candidates = buildMarketCandidates(
      fullPrediction.markets,
      fullPrediction.estimatedOdds,
      fullPrediction.confidence,
      fullPrediction.dataQuality.insufficientData
    );

    const featureSets = await buildCandidateFeatureSets(fullPrediction, match.leagueCode, candidates);

    let matchContributedRows = false;
    for (const { candidate, features } of featureSets) {
      const correct = evaluateMarketOutcome(candidate.marketKey, candidate.outcomeLabel, fullPrediction.markets, {
        homeGoals: match.finalScoreHome,
        awayGoals: match.finalScoreAway,
      });
      if (correct === null) continue; // mercato non verificabile (es. HT/ST)

      csvRows.push([...features, correct ? 1 : 0].join(','));
      exportedRows += 1;
      matchContributedRows = true;
    }

    if (matchContributedRows) matchesUsed += 1;
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, csvRows.join('\n'), 'utf-8');

  logger.info(
    `Export training data completato: ${exportedRows} righe da ${matchesUsed} partite (${skippedMatches} partite saltate per dati mancanti). File: ${outputPath}`
  );
  console.log(`Righe esportate: ${exportedRows}`);
  console.log(`Partite utilizzate: ${matchesUsed}`);
  console.log(`Partite saltate (dati insufficienti): ${skippedMatches}`);
  console.log(`File CSV: ${outputPath}`);
}

main()
  .catch((error) => {
    logger.error("Errore durante l'export dei dati di training", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDataSource();
  });
