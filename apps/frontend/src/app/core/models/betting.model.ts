/**
 * Modelli TypeScript per il modulo "Schedina AI" (lato frontend).
 * Copia di lavoro della definizione canonica in /libs/shared/betting.types.ts
 * e della copia backend in apps/backend/src/types/betting.ts: in questo
 * monorepo i tipi di dominio non sono importati cross-package (non esiste un
 * workspace "libs" configurato in build), quindi vengono mantenuti duplicati
 * manualmente tra frontend e backend, come già avviene per League/Match/Prediction.
 */

/** Singolo evento (partita + mercato + giocata) all'interno di una schedina. */
export interface BettingEvent {
  id: string;
  campionato: string;
  partita: string;
  mercato: string;
  giocata: string;
  quota: number;
  esitoPrevisto: string;
  affidabilita: number;
}

/** Schedina completa generata dall'AI: 5-7 eventi con quota totale nel range target (4.00-5.00). */
export interface BettingTicket {
  id: string;
  quotaTotale: number;
  importoGiocato: number;
  vincitaPotenziale: number;
  eventi: BettingEvent[];
  affidabilitaTotale: number;
}

/** Piano di scommesse incrementali (una schedina per settimana, capitale compounding). */
export interface BettingPlan {
  obiettivo: number;
  quotaMedia: number;
  tickets: BettingTicket[];
}

/** Parametri per la richiesta di generazione del piano incrementale. */
export interface BettingPlanRequest {
  importoGiocato: number;
  obiettivo: number;
  settimane?: number;
  quotaMedia?: number;
}
