/**
 * Wrapper generico attorno a node-cache per centralizzare la logica di
 * caching in memoria (get-or-set con TTL) usata dai servizi che chiamano
 * i provider esterni.
 */
import NodeCache from 'node-cache';

const cache = new NodeCache({ checkperiod: 120 });

// Deduplica le richieste concorrenti per la stessa chiave: se più richieste
// HTTP arrivano nello stesso istante (es. più partite dello stesso turno che
// condividono una squadra, o il pulsante "Pronostico" cliccato più volte
// mentre la prima chiamata è ancora in corso) senza questa mappa ognuna
// invocherebbe di nuovo il `loader`, moltiplicando inutilmente le chiamate ai
// provider esterni e contribuendo al rate limiting (es. i 10 richieste/minuto
// del piano free di football-data.org).
const inFlight = new Map<string, Promise<unknown>>();

export async function getOrSetCache<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>
): Promise<T> {
  const cached = cache.get<T>(key);
  if (cached !== undefined) {
    return cached;
  }

  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) {
    return pending;
  }

  const promise = (async () => {
    try {
      const value = await loader();
      cache.set(key, value, ttlSeconds);
      return value;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

export function clearCache(): void {
  cache.flushAll();
  inFlight.clear();
}

