/**
 * Modelli TypeScript per il modulo "Schedina AI".
 * Copia di lavoro (importata da services/betting-ai.service.ts e
 * controllers/betting.controller.ts) della definizione canonica in
 * /libs/shared/betting.types.ts — vedi quel file per la spiegazione del
 * perché non è un vero import cross-package in questo monorepo. Mantenere
 * le due copie sincronizzate se si modifica la forma dei dati.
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

/** Schedina completa generata dall'AI: 5-7 eventi con quota totale nel range target. */
export interface BettingTicket {
  id: string;
  quotaTotale: number;
  importoGiocato: number;
  vincitaPotenziale: number;
  eventi: BettingEvent[];
  affidabilitaTotale: number;
}

/** Piano di scommesse incrementali (una schedina per settimana, importo crescente). */
export interface BettingPlan {
  obiettivo: number;
  quotaMedia: number;
  tickets: BettingTicket[];
}
