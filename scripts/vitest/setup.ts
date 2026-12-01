/**
 * Rejestruje każdy plik testowy jako co najmniej jeden test.
 *
 * Testy w `scripts/` są **skryptami**: importują moduł, sprawdzają `assert`-em
 * i kończą się komunikatem „OK…”. `tsx` uruchamia je jako zwykły program, ale
 * Vitest traktuje plik bez `describe`/`it` jako „No test suite found” i liczy
 * go jako porażkę — mimo że wszystkie asercje przeszły.
 *
 * Zamiast przepisywać 38 plików na `it()` (co tylko opakowałoby istniejący kod),
 * rejestrujemy pusty test. Błąd asercji nadal wywala plik — różni się tylko
 * miejsce zgłoszenia, a nie to, czy test przechodzi.
 *
 * Kolejność ma znaczenie: setup leci **przed** ciałem pliku, więc pusty `it`
 * jest już wtedy w kolejce; ciało pliku wykonuje się przy imporcie i jeśli
 * rzuci, cały plik jest czerwony.
 */
import { it } from "vitest";

it("skrypt testowy (asercje w ciele pliku)", () => {
  // Intencjonalnie pusty: cała praca dzieje się przy imporcie modułu.
});
