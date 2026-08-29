/**
 * Test per la risoluzione cross-provider degli id squadra in TheSportsDbProvider.
 *
 * Contesto (bug osservato in produzione): quando football-data.org fallisce
 * (rate limit 429), ProviderManager passa al fallback TheSportsDB passando lo
 * STESSO teamId composito usato dal provider primario (es.
 * "football-data:66"). Prima di questa fix, TheSportsDbProvider estraeva
 * ciecamente la parte numerica ("66") e la usava come proprio id nativo,
 * interrogando così una squadra completamente diversa (o inesistente) e
 * restituendo silenziosamente dati di forma/H2H sbagliati o vuoti — da cui il
 * sintomo "le ultime 3 partite non vengono correttamente recuperate".
 *
 * Ora il provider riconosce che l'id non gli appartiene e, se disponibile un
 * nome squadra, lo risolve tramite ricerca per nome (searchteams.php) prima
 * di interrogare gli endpoint di forma/H2H.
 */
import axios from 'axios';
import { TheSportsDbProvider } from '../src/providers/thesportsdb.provider';

jest.mock('axios');

function mockAxiosClient(getImpl: (url: string, config?: any) => Promise<{ data: any }>) {
  const get = jest.fn(getImpl);
  (axios.create as jest.Mock).mockReturnValue({ get });
  return get;
}

describe('TheSportsDbProvider - risoluzione cross-provider degli id', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('usa direttamente l\'id nativo quando il teamId appartiene già a thesportsdb', async () => {
    const get = mockAxiosClient(async (url) => {
      if (url === '/eventslast.php') {
        return { data: { results: [] } };
      }
      throw new Error(`URL non atteso: ${url}`);
    });

    const provider = new TheSportsDbProvider();
    const form = await provider.getTeamForm('thesportsdb:133604', 'SA');

    expect(get).toHaveBeenCalledWith('/eventslast.php', { params: { id: '133604' } });
    expect(form.goalsScoredAvg).toBe(0);
  });

  it('risolve per nome un teamId di un altro provider tramite searchteams.php', async () => {
    const get = mockAxiosClient(async (url, config) => {
      if (url === '/searchteams.php') {
        expect(config.params.t).toBe('Juventus FC');
        return {
          data: {
            teams: [{ idTeam: '133676', strTeam: 'Juventus' }],
          },
        };
      }
      if (url === '/eventslast.php') {
        expect(config.params.id).toBe('133676');
        return {
          data: {
            results: [
              {
                idHomeTeam: '133676',
                idAwayTeam: '999',
                intHomeScore: '2',
                intAwayScore: '1',
              },
            ],
          },
        };
      }
      throw new Error(`URL non atteso: ${url}`);
    });

    const provider = new TheSportsDbProvider();
    // teamId "football-data:66" NON appartiene a thesportsdb: deve risolvere
    // per nome invece di usare "66" come id nativo (che sarebbe sbagliato).
    const form = await provider.getTeamForm('football-data:66', 'SA', 'Juventus FC');

    expect(get).toHaveBeenCalledWith('/searchteams.php', { params: { t: 'Juventus FC' } });
    expect(form.lastResults).toEqual(['W']);
    expect(form.goalsScoredAvg).toBe(2);
  });

  it('lancia un errore chiaro se il teamId è di un altro provider e non è possibile risolverlo per nome', async () => {
    mockAxiosClient(async () => {
      throw new Error('non dovrebbe essere chiamato senza un nome da cercare');
    });

    const provider = new TheSportsDbProvider();

    await expect(provider.getTeamForm('football-data:66', 'SA')).rejects.toThrow(
      /Impossibile determinare l'id nativo/
    );
  });

  it('getHeadToHead restituisce valori neutri (senza lanciare) se la risoluzione per nome fallisce', async () => {
    mockAxiosClient(async (url) => {
      if (url === '/searchteams.php') {
        return { data: { teams: [] } };
      }
      throw new Error(`URL non atteso: ${url}`);
    });

    const provider = new TheSportsDbProvider();
    const h2h = await provider.getHeadToHead(
      'football-data:66',
      'football-data:109',
      'Squadra Sconosciuta',
      'Altra Squadra Sconosciuta'
    );

    expect(h2h).toEqual({ totalMatches: 0, homeWins: 0, draws: 0, awayWins: 0 });
  });
});
