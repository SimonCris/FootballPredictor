/**
 * POST /api/admin/sync-results -> esegue manualmente il job di sync risultati.
 */
import { Request, Response } from 'express';
import { syncPendingMatchResults } from '../services/results-sync.service';
import { logger } from '../utils/logger';

export async function triggerResultsSync(_req: Request, res: Response): Promise<void> {
  try {
    const result = await syncPendingMatchResults();
    res.json(result);
  } catch (error) {
    logger.error('Errore durante la sincronizzazione manuale dei risultati', error);
    res.status(500).json({
      error: 'Impossibile sincronizzare i risultati al momento.',
      details: error instanceof Error ? error.message : String(error),
    });
  }
}
