/**
 * Trwały (IndexedDB) cache odpowiedzi sieciowych — geokodowanie i marszruty.
 *
 * Powód: Nominatim i OSRM są darmowe, ale mają twarde limity zapytań
 * (1 zapytanie/s), a odpowiedzi prawie się nie zmieniają. Bez trwałego cache
 * po każdym odświeżeniu strony (albo w nowej karcie) użytkownik ponownie
 * płaci limitem za te same ulice i te same trasy.
 *
 * Zasady:
 * - **Strefa + wpis**: trwały cache jest tylko dla danych, które zależą wyłącznie
 *   od współrzędnych/zapytania i nie zmieniają się w czasie (nazwa ulicy,
 *   geometria piesza). Ceny, rozkłady i pozycje GPS tu nie trafiają.
 * - **TTL**: wpis ma własny `expiresAt`; przeterminowany jest ignorowany i
 *   nadpisywany, więc nie ma potrzeby czyszczenia po czasie.
 * - **Limity**: `maxEntries` chroni przed rozrostem bazy (każdy wpis to
 *   kilkanaście kB geometrii).
 * - **Best-effort**: brak IndexedDB (tryb prywatny, brak zgody) nie może
 *   wywrócić funkcji — cache jest optymalizacją, nie warunkiem działania.
 */

import { idbDeleteKv, idbGetKv, idbSetKv } from "@/lib/engine/storage";

export interface CachedEntry<T> {
  value: T;
  /** Timestamp wygaśnięcia (ms). */
  expiresAt: number;
}

export interface PersistentCacheOptions {
  /** Prefix kluczy w IndexedDB — jeden prefix na typ danych. */
  namespace: string;
  /** Czas życia wpisu w ms. */
  ttlMs: number;
  /** Maksymalna liczba wpisów utrzymywanych w tej przestrzeni. */
  maxEntries: number;
  /** Wstrzykiwane w testach; domyślnie `Date.now`. */
  now?: () => number;
}

const INDEX_KEY = (namespace: string) => `${namespace}:__index__`;

/**
 * Cache z pamięcią podręczną (synchroniczną) i zapisem do IndexedDB (asynchronicznym).
 *
 * Odczyt jest dwuetapowy: najpierw mapa w pamięci (natychmiast), potem
 * IndexedDB (ciepły start po odświeżeniu strony). Zapis trafia do IndexedDB
 * w tle, więc nie opóźnia odpowiedzi dla użytkownika.
 */
export class PersistentCache<T> {
  private memory = new Map<string, CachedEntry<T>>();
  private readonly namespace: string;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  /** Kolejka zapisów — indeks i wpisy muszą lądować razem. */
  private writeChain: Promise<void> = Promise.resolve();

  constructor(options: PersistentCacheOptions) {
    this.namespace = options.namespace;
    this.ttlMs = options.ttlMs;
    this.maxEntries = Math.max(1, options.maxEntries);
    this.now = options.now ?? Date.now;
  }

  private key(key: string): string {
    return `${this.namespace}:${key}`;
  }

  private isFresh(entry: CachedEntry<T> | null | undefined): entry is CachedEntry<T> {
    return !!entry && entry.expiresAt > this.now();
  }

  /** Odczyt synchroniczny — tylko pamięć procesu. */
  peek(key: string): T | undefined {
    const entry = this.memory.get(key);
    if (!this.isFresh(entry)) {
      if (entry) this.memory.delete(key);
      return undefined;
    }
    return entry!.value;
  }

  /** Odczyt z pamięci, a przy pudle — z IndexedDB. */
  async get(key: string): Promise<T | undefined> {
    const local = this.peek(key);
    if (local !== undefined) return local;
    try {
      const entry = await idbGetKv<CachedEntry<T>>(this.key(key));
      if (!this.isFresh(entry)) return undefined;
      this.memory.set(key, entry!);
      return entry!.value;
    } catch {
      return undefined;
    }
  }

  /** Zapis: pamięć od razu, IndexedDB w tle (bez blokowania wywołującego). */
  set(key: string, value: T): void {
    const entry: CachedEntry<T> = { value, expiresAt: this.now() + this.ttlMs };
    this.memory.set(key, entry);
    void this.persist(key, entry);
  }

  /** Wersja z czekaniem na zapis — dla testów i miejsc, gdzie liczy się trwałość. */
  async setAndFlush(key: string, value: T): Promise<void> {
    this.set(key, value);
    await this.writeChain;
  }

  private persist(key: string, entry: CachedEntry<T>): void {
    this.writeChain = this.writeChain
      .then(() => this.writeIndexEntry(key))
      .then(() => idbSetKv(this.key(key), entry))
      .catch(() => undefined);
  }

  /**
   * Dopisuje klucz do indeksu i przycina najstarsze wpisy.
   *
   * Osobny indeks jest potrzebny, bo IndexedDB nie ma taniego „policz i usuń
   * najstarsze” bez kursora po całej przestrzeni. Indeks to zwykła tablica
   * kluczy w kolejności zapisu.
   */
  private async writeIndexEntry(key: string): Promise<void> {
    const indexRaw = await idbGetKv<{ keys: string[] }>(INDEX_KEY(this.namespace));
    const keys = indexRaw?.keys ? [...indexRaw.keys] : [];
    const filtered = keys.filter((existing) => existing !== key);
    filtered.push(key);
    while (filtered.length > this.maxEntries) {
      const evicted = filtered.shift()!;
      this.memory.delete(evicted);
    }
    await idbSetKv(INDEX_KEY(this.namespace), { keys: filtered });
  }

  /** Usuwa wpis (np. gdy odpowiedź okazała się nieprawidłowa). */
  delete(key: string): void {
    this.memory.delete(key);
    void this.remove(key);
  }

  /** Wersja z czekaniem na usunięcie — dla testów. */
  async deleteAndFlush(key: string): Promise<void> {
    this.memory.delete(key);
    await this.remove(key);
  }

  private async remove(key: string): Promise<void> {
    await this.writeChain.catch(() => undefined);
    try {
      await idbDeleteKv(this.key(key));
      const indexRaw = await idbGetKv<{ keys: string[] }>(INDEX_KEY(this.namespace));
      if (!indexRaw?.keys) return;
      await idbSetKv(INDEX_KEY(this.namespace), {
        keys: indexRaw.keys.filter((existing) => existing !== key),
      });
    } catch {
      /* Brak IndexedDB — pamięć już wyczyszczona, to wystarczy. */
    }
  }

  /** Tylko do testów i diagnostyki. */
  get size(): number {
    return this.memory.size;
  }
}
