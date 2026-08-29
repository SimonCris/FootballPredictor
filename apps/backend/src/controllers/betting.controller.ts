/**
 * GET /api/betting/ticket -> genera una schedina AI singola.
 * GET /api/betting/plan   -> genera un piano di scommesse incrementali.
 * Vedi services/betting-ai.service.ts per la logica di generazione/validazione.
 */
import { Request, Response } from 'express';
import { generateBettingPlan, generateBettingTicket } from '../services/betting-ai.service';
import { logger } from '../utils/logger';

/** Legge un parametro query numerico obbligatorio, restituendo `undefined` se assente o non valido. */
function parseRequiredFloat(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Legge un parametro query intero opzionale, restituendo `undefined` se assente o non valido. */
function parseOptionalInt(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** GET /api/betting/ticket?importoGiocato=10 */
export async function getBettingTicket(req: Request, res: Response): Promise<void> {
  const importoGiocato = parseRequiredFloat(req.query.importoGiocato) ?? 10;

  if (importoGiocato <= 0) {
    res.status(400).json({ error: 'Il parametro "importoGiocato" deve essere un numero positivo.' });
    return;
  }

  try {
    const ticket = await generateBettingTicket(importoGiocato);
    res.json(ticket);
  } catch (err) {
    logger.error('Errore nella generazione della schedina AI', err);
    res.status(502).json({
      error: 'Impossibile generare la schedina AI al momento. Riprovare più tardi.',
      details: err instanceof Error ? err.message : String(err),
    });
  }
}

/** GET /api/betting/plan?importoGiocato=10&obiettivo=1000&settimane=8&quotaMedia=4.5 */
export async function getBettingPlan(req: Request, res: Response): Promise<void> {
  const importoGiocato = parseRequiredFloat(req.query.importoGiocato) ?? 10;
  const obiettivo = parseRequiredFloat(req.query.obiettivo) ?? 1000;
  const settimane = parseOptionalInt(req.query.settimane);
  const quotaMedia = parseRequiredFloat(req.query.quotaMedia);

  if (importoGiocato <= 0) {
    res.status(400).json({ error: 'Il parametro "importoGiocato" deve essere un numero positivo.' });
    return;
  }
  if (obiettivo <= importoGiocato) {
    res.status(400).json({ error: 'Il parametro "obiettivo" deve essere maggiore di "importoGiocato".' });
    return;
  }
  if (settimane !== undefined && (settimane < 1 || settimane > 52)) {
    res.status(400).json({ error: 'Il parametro "settimane" deve essere un intero tra 1 e 52.' });
    return;
  }

  try {
    const plan = await generateBettingPlan({ importoGiocato, obiettivo, settimane, quotaMedia });
    res.json(plan);
  } catch (err) {
    logger.error('Errore nella generazione del piano di scommesse AI', err);
    res.status(502).json({
      error: 'Impossibile generare il piano di scommesse al momento. Riprovare più tardi.',
      details: err instanceof Error ? err.message : String(err),
    });
  }
}
