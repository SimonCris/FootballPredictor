/** Pesi per le ultime 5 partite, dal più recente (indice 0) al meno recente. */
export const FORM_WEIGHTS = [5, 4, 3, 2, 1];
export const RESULT_POINTS: Record<'W' | 'D' | 'L', number> = { W: 3, D: 1, L: 0 };

/**
 * Calcola un punteggio di forma normalizzato in [0, 1] a partire dagli ultimi
 * risultati, dando più peso alle partite più recenti.
 */
export function computeFormScore(lastResults: Array<'W' | 'D' | 'L'>): number {
  if (lastResults.length === 0) return 0.5; // nessun dato: forma neutra
  let weightedSum = 0;
  let weightTotal = 0;
  lastResults.forEach((result, index) => {
    const weight = FORM_WEIGHTS[index] ?? 1;
    weightedSum += RESULT_POINTS[result] * weight;
    weightTotal += weight * 3; // 3 = punteggio massimo (vittoria)
  });
  return weightTotal === 0 ? 0.5 : weightedSum / weightTotal;
}
