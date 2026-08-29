/**
 * Test di integrazione per il modulo "Schedina AI" (betting-ai.service.ts).
 * matchday.service e prediction.service vengono mockati: getNextMatchday
 * restituisce una partita fittizia per campionato, getMatchPrediction usa la
 * funzione PURA `computePrediction` (la stessa usata in produzione) per
 * ottenere pronostici realistici e internamente coerenti, senza dipendere da
 * chiamate di rete verso i provider esterni.
 */
import { computePrediction } from '../src/services/prediction.service';
import { Match, Prediction, TeamForm } from '../src/types/domain';

jest.mock('../src/services/matchday.service');
jest.mock('../src/services/prediction.service', () => {
  const actual = jest.requireActual('../src/services/prediction.service');
  return { ...actual, getMatchPrediction: jest.fn() };
});

import { getNextMatchday } from '../src/services/matchday.service';
import { getMatchPrediction } from '../src/services/prediction.service';
import { generateBettingPlan, generateBettingTicket } from '../src/services/betting-ai.service';

const mockedGetNextMatchday = getNextMatchday as jest.MockedFunction<typeof getNextMatchday>;
const mockedGetMatchPrediction = getMatchPrediction as jest.MockedFunction<typeof getMatchPrediction>;

function buildForm(overrides: Partial<TeamForm> = {}): TeamForm {
  return {
    teamId: 'team',
    lastResults: ['W', 'W', 'D', 'W', 'L'],
    goalsScoredAvg: 1.8,
    goalsConcededAvg: 0.9,
    ...overrides,
  };
}

function buildMatch(leagueCode: string, index: number): Match {
  return {
    id: `${leagueCode}:match-${index}`,
    leagueCode,
    utcDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    status: 'SCHEDULED',
    homeTeam: { id: `${leagueCode}-home-${index}`, name: `Home FC ${index}` },
    awayTeam: { id: `${leagueCode}-away-${index}`, name: `Away FC ${index}` },
    source: 'test',
  };
}

/**
 * Pronostico "favorevole alla squadra di casa ma non schiacciante": produce
 * una doppia chance 1X con probabilità intorno al 70-75%, che ricade nel
 * range di quota singola richiesto dalla schedina AI (1.16-1.50) e supera
 * la soglia minima di affidabilità di default (55/100).
 */
function buildReliablePrediction(match: Match): Prediction {
  return computePrediction({
    match,
    homeForm: buildForm({ teamId: match.homeTeam.id, goalsScoredAvg: 2.0, goalsConcededAvg: 0.7 }),
    awayForm: buildForm({
      teamId: match.awayTeam.id,
      lastResults: ['L', 'D', 'L', 'W', 'L'],
      goalsScoredAvg: 1.0,
      goalsConcededAvg: 1.5,
    }),
    headToHead: { totalMatches: 4, homeWins: 3, draws: 1, awayWins: 0 },
  });
}

describe('betting-ai.service', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    // Una partita fittizia "affidabile" per ciascuno dei 7 campionati
    // supportati, così il pool di candidati è abbastanza ampio da comporre
    // una schedina completa (BETTING_MIN_EVENTS..BETTING_MAX_EVENTS).
    mockedGetNextMatchday.mockImplementation(async (league) => [buildMatch(league.code, 1)]);
    mockedGetMatchPrediction.mockImplementation(async (match) => buildReliablePrediction(match));
  });

  describe('generateBettingTicket', () => {
    it('genera una schedina con 5-7 eventi e quota totale nel range 4.00-5.00', async () => {
      const ticket = await generateBettingTicket(50);

      expect(ticket.eventi.length).toBeGreaterThanOrEqual(5);
      expect(ticket.eventi.length).toBeLessThanOrEqual(7);
      expect(ticket.quotaTotale).toBeGreaterThanOrEqual(4.0);
      expect(ticket.quotaTotale).toBeLessThanOrEqual(5.0);

      // Ogni singolo evento deve rispettare i vincoli di quota "sicura".
      ticket.eventi.forEach((evento) => {
        expect(evento.quota).toBeGreaterThanOrEqual(1.16);
        expect(evento.quota).toBeLessThanOrEqual(1.5);
        expect(evento.affidabilita).toBeGreaterThanOrEqual(55);
      });
    });

    it('calcola la vincita potenziale come importo giocato moltiplicato per la quota totale', async () => {
      const ticket = await generateBettingTicket(20);
      expect(ticket.vincitaPotenziale).toBeCloseTo(ticket.importoGiocato * ticket.quotaTotale, 2);
    });

    it('rifiuta un importo giocato non positivo', async () => {
      await expect(generateBettingTicket(0)).rejects.toThrow();
      await expect(generateBettingTicket(-5)).rejects.toThrow();
    });

    it('solleva un errore chiaro se nessuna partita è disponibile', async () => {
      mockedGetNextMatchday.mockResolvedValue([]);
      await expect(generateBettingTicket(10)).rejects.toThrow(/Nessuna partita/);
    });
  });

  describe('generateBettingPlan', () => {
    it('genera un piano con almeno una schedina verso l\'obiettivo richiesto', async () => {
      const plan = await generateBettingPlan({ importoGiocato: 50, obiettivo: 500 });

      expect(plan.obiettivo).toBe(500);
      expect(plan.tickets.length).toBeGreaterThan(0);
      expect(plan.quotaMedia).toBeGreaterThan(1);
      // Il capitale cresce settimana dopo settimana (crescita composta ottimistica).
      for (let i = 1; i < plan.tickets.length; i++) {
        expect(plan.tickets[i].importoGiocato).toBeGreaterThanOrEqual(plan.tickets[i - 1].importoGiocato);
      }
    });

    it('rispetta il numero di settimane esplicitamente richiesto', async () => {
      const plan = await generateBettingPlan({ importoGiocato: 10, obiettivo: 1000, settimane: 4 });
      expect(plan.tickets).toHaveLength(4);
    });

    it('rifiuta un obiettivo non superiore all\'importo giocato', async () => {
      await expect(generateBettingPlan({ importoGiocato: 100, obiettivo: 100 })).rejects.toThrow();
      await expect(generateBettingPlan({ importoGiocato: 100, obiettivo: 50 })).rejects.toThrow();
    });
  });
});
