/**
 * Minimalny generator kodów QR (tryb bajtowy, poziomy korekcji L, wersje 1–10).
 *
 * Po co własna implementacja: kod QR jest potrzebny na jednym ekranie planera,
 * a biblioteka do QR to kolejna zależność w produkcyjnym bundlu (i kolejny
 * podmiot w CSP). Wersje 1–10 pokrywają do 274 bajtów danych — link do trasy
 * ma ~60 znaków, więc zapas jest duży, a kod pozostaje rzadki i czytelny
 * z ekranu telefonu.
 *
 * Algorytm jest standardowy (ISO/IEC 18004): kodowanie bajtów → kod Reeda-
 * Solomona nad GF(256) → przeplot bloków → wzory funkcji → wybór maski po
 * karze → informacje formatu i wersji.
 */

/** Liczba bajtów korekcji w jednym bloku, dla poziomu L i wersji 1–10. */
const EC_CODEWORDS_PER_BLOCK = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18] as const;
/** Liczba bloków korekcji, dla poziomu L i wersji 1–10. */
const EC_BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4] as const;
/** Łączna liczba bajtów (dane + korekcja), wersje 1–10. */
const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346] as const;
/** Pozycje środków wzorów wyrównania (bez 6), wersje 1–10. */
const ALIGNMENT_CENTERS: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const MAX_VERSION = 10;

function dataCodewordsFor(version: number): number {
  return TOTAL_CODEWORDS[version] - EC_CODEWORDS_PER_BLOCK[version] * EC_BLOCKS[version];
}

/** Bajty do zakodowania w trybie bajtowym: 4 bity trybu + licznik + dane. */
function lengthBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

/** Kodowanie danych z terminatorem i dopełnieniem do pełnych bajtów. */
function buildDataCodewords(bytes: readonly number[], version: number): number[] {
  const capacity = dataCodewordsFor(version);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, lengthBits(version));
  for (const byte of bytes) push(byte, 8);
  // Terminator: do 4 zer, ale nigdy ponad pojemność.
  for (let i = 0; i < 4 && bits.length < capacity * 8; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j += 1) value = (value << 1) | bits[i + j];
    codewords.push(value);
  }
  // Naprzemienne bajty dopełnienia ze standardu.
  const pad = [0xec, 0x11];
  for (let i = 0; codewords.length < capacity; i += 1) codewords.push(pad[i % 2]);
  return codewords;
}

/** Tablice log/antylog dla GF(256) z wielomianem 0x11D. */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

/** Wielomian generatora dla `degree` bajtów korekcji. */
function generatorPolynomial(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function reedSolomon(data: readonly number[], ecCount: number): number[] {
  const gen = generatorPolynomial(ecCount);
  const remainder = new Array<number>(ecCount).fill(0);
  for (const byte of data) {
    const factor = byte ^ (remainder[0] ?? 0);
    remainder.shift();
    remainder.push(0);
    for (let i = 0; i < ecCount; i += 1) remainder[i] ^= gfMul(gen[i + 1], factor);
  }
  return remainder;
}

/** Dzieli dane na bloki, dokłada korekcję i przeplata jak wymaga standard. */
function interleaveWithEcc(data: readonly number[], version: number): number[] {
  const blocks = EC_BLOCKS[version];
  const ecPerBlock = EC_CODEWORDS_PER_BLOCK[version];
  const total = TOTAL_CODEWORDS[version];
  const shortBlockLength = Math.floor(total / blocks) - ecPerBlock;
  const longBlocks = total % blocks;
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < blocks; i += 1) {
    const length = shortBlockLength + (i >= blocks - longBlocks ? 1 : 0);
    const chunk = data.slice(offset, offset + length);
    offset += length;
    dataBlocks.push([...chunk]);
    ecBlocks.push(reedSolomon(chunk, ecPerBlock));
  }
  const result: number[] = [];
  const maxData = Math.max(...dataBlocks.map((block) => block.length));
  for (let i = 0; i < maxData; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) result.push(block[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (const block of ecBlocks) result.push(block[i]);
  }
  return result;
}

/** BCH(15,5) dla informacji formatu — maska 0x5412 jak w standardzie. */
function formatBits(maskPattern: number): number {
  const data = (0b01 << 3) | maskPattern; // 01 = poziom korekcji L
  let value = data << 10;
  const generator = 0b10100110111;
  for (let i = 14; i >= 10; i -= 1) {
    if ((value >> i) & 1) value ^= generator << (i - 10);
  }
  return ((data << 10) | value) ^ 0b101010000010010;
}

/** BCH(18,6) dla informacji wersji (wersje 7+). */
function versionBits(version: number): number {
  let value = version << 12;
  const generator = 0b1111100100101;
  for (let i = 17; i >= 12; i -= 1) {
    if ((value >> i) & 1) value ^= generator << (i - 12);
  }
  return (version << 12) | value;
}

type Matrix = boolean[][];

function newMatrix(size: number): Matrix {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
}

/** Wzory funkcji: znajdźki, wyrównania, taktowanie, ciemny moduł i rezerwy. */
function drawFunctionPatterns(matrix: Matrix, version: number, reserved: Matrix): void {
  const size = matrix.length;
  const setDark = (row: number, col: number, dark: boolean) => {
    matrix[row][col] = dark;
    reserved[row][col] = true;
  };

  for (let i = 0; i < size; i += 1) {
    setDark(6, i, i % 2 === 0);
    setDark(i, 6, i % 2 === 0);
  }

  const finderCenters: Array<[number, number]> = [
    [3, 3],
    [3, size - 4],
    [size - 4, 3],
  ];
  for (const [rowCenter, colCenter] of finderCenters) {
    for (let dr = -4; dr <= 4; dr += 1) {
      for (let dc = -4; dc <= 4; dc += 1) {
        const row = rowCenter + dr;
        const col = colCenter + dc;
        if (row < 0 || col < 0 || row >= size || col >= size) continue;
        const distance = Math.max(Math.abs(dr), Math.abs(dc));
        setDark(row, col, distance !== 2 && distance !== 4);
      }
    }
  }

  const centers = ALIGNMENT_CENTERS[version];
  for (const rowCenter of centers) {
    for (const colCenter of centers) {
      // Wzór wyrównania nie może przykryć znajdźki.
      if (
        (rowCenter <= 8 && colCenter <= 8) ||
        (rowCenter <= 8 && colCenter >= size - 9) ||
        (rowCenter >= size - 9 && colCenter <= 8)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const distance = Math.max(Math.abs(dr), Math.abs(dc));
          setDark(rowCenter + dr, colCenter + dc, distance !== 1);
        }
      }
    }
  }

  // Ciemny moduł (0, size-8) i rezerwa na informacje formatu/wersji.
  setDark(size - 8, 8, true);
  for (let i = 0; i <= 8; i += 1) {
    if (!reserved[8][i]) setDark(8, i, false);
    if (!reserved[i][8]) setDark(i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) {
    setDark(8, size - 1 - i, false);
    setDark(size - 1 - i, 8, false);
  }
  if (version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        setDark(size - 11 + j, i, false);
        setDark(i, size - 11 + j, false);
      }
    }
  }
}

function drawFormatAndVersion(matrix: Matrix, version: number, mask: number): void {
  const size = matrix.length;
  const bits = formatBits(mask);
  const bit = (index: number) => ((bits >> index) & 1) === 1;

  /*
   * Dwie kopie informacji formatu. Uwaga na orientację: standard podaje
   * `(kolumna, wiersz)`, więc `(8, i)` to `matrix[i][8]`, nie `matrix[8][i]`.
   * Zamiana tych dwóch osi daje kod, który wygląda poprawnie, ale czytniki
   * odczytują z niego inną maskę i nie potrafią go złożyć.
   */
  for (let i = 0; i <= 5; i += 1) matrix[i][8] = bit(i);
  matrix[7][8] = bit(6);
  matrix[8][8] = bit(7);
  matrix[8][7] = bit(8);
  for (let i = 9; i < 15; i += 1) matrix[8][14 - i] = bit(i);

  for (let i = 0; i < 8; i += 1) matrix[8][size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i += 1) matrix[size - 15 + i][8] = bit(i);
  // Stały, ciemny moduł nad lewą znajdźką.
  matrix[size - 8][8] = true;

  if (version >= 7) {
    const value = versionBits(version);
    for (let i = 0; i < 18; i += 1) {
      // Standard numeruje bity wersji od najmłodszego (b0..b17).
      const dark = ((value >> i) & 1) === 1;
      matrix[Math.floor(i / 3)][size - 11 + (i % 3)] = dark;
      matrix[size - 11 + (i % 3)][Math.floor(i / 3)] = dark;
    }
  }
}

/** Wypełnia dane po zygzaku od prawej do lewej, z pominięciem kolumny taktowania. */
function placeData(matrix: Matrix, reserved: Matrix, codewords: readonly number[]): void {
  const size = matrix.length;
  let byteIndex = 0;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1; // kolumna taktowania jest pomijana
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let k = 0; k < 2; k += 1) {
        const target = col - k;
        if (reserved[row][target]) continue;
        let dark = false;
        if (byteIndex < codewords.length) {
          dark = ((codewords[byteIndex] >> (7 - bitIndex)) & 1) === 1;
        }
        matrix[row][target] = dark;
        bitIndex += 1;
        if (bitIndex === 8) {
          bitIndex = 0;
          byteIndex += 1;
        }
      }
    }
    upward = !upward;
  }
  if (byteIndex * 8 + bitIndex < totalBits && byteIndex < codewords.length) {
    throw new Error("QR: nie umieszczono wszystkich bajtów");
  }
}

const MASKS: ReadonlyArray<(row: number, col: number) => boolean> = [
  (row, col) => (row + col) % 2 === 0,
  (row) => row % 2 === 0,
  (_row, col) => col % 3 === 0,
  (row, col) => (row + col) % 3 === 0,
  (row, col) => (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0,
  (row, col) => ((row * col) % 2) + ((row * col) % 3) === 0,
  (row, col) => (((row * col) % 2) + ((row * col) % 3)) % 2 === 0,
  (row, col) => (((row + col) % 2) + ((row * col) % 3)) % 2 === 0,
];

function applyMask(matrix: Matrix, reserved: Matrix, mask: number): Matrix {
  const maskFn = MASKS[mask];
  return matrix.map((row, rowIndex) =>
    row.map((dark, colIndex) =>
      reserved[rowIndex][colIndex] ? dark : dark !== maskFn(rowIndex, colIndex),
    ),
  );
}

/** Kary z tabeli 23 standardu — mniejsza wygrywa. */
function penalty(matrix: Matrix): number {
  const size = matrix.length;
  let score = 0;

  const lineScore = (get: (index: number) => boolean): number => {
    let total = 0;
    let run = 1;
    for (let i = 1; i < size; i += 1) {
      if (get(i) === get(i - 1)) run += 1;
      else {
        if (run >= 5) total += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) total += 3 + (run - 5);
    return total;
  };

  for (let row = 0; row < size; row += 1) score += lineScore((index) => matrix[row][index]);
  for (let col = 0; col < size; col += 1) score += lineScore((index) => matrix[index][col]);

  for (let row = 0; row < size - 1; row += 1) {
    for (let col = 0; col < size - 1; col += 1) {
      const dark = matrix[row][col];
      if (
        dark === matrix[row][col + 1] &&
        dark === matrix[row + 1][col] &&
        dark === matrix[row + 1][col + 1]
      ) {
        score += 3;
      }
    }
  }

  // Wzór 1:1:3:1:1 otoczony czterema jasnymi modułami.
  const finderLike = (cells: readonly boolean[]): boolean => {
    for (let i = 0; i + 11 <= cells.length; i += 1) {
      const slice = cells.slice(i, i + 11);
      const pattern = [true, false, true, true, true, false, true];
      const matchesForward =
        slice.slice(0, 7).every((cell, index) => cell === pattern[index]) &&
        slice.slice(7).every((cell) => cell === false);
      const matchesBackward =
        slice.slice(4).every((cell, index) => cell === pattern[index]) &&
        slice.slice(0, 4).every((cell) => cell === false);
      if (matchesForward || matchesBackward) return true;
    }
    return false;
  };
  for (let row = 0; row < size; row += 1) {
    if (finderLike(matrix[row])) score += 40;
  }
  for (let col = 0; col < size; col += 1) {
    if (finderLike(matrix.map((row) => row[col]))) score += 40;
  }

  const darkCount = matrix.flat().filter(Boolean).length;
  const ratio = Math.floor((Math.abs(darkCount * 100 - size * size * 50) * 1) / (size * size * 5));
  score += ratio * 10;
  return score;
}

export interface QrCode {
  /** `true` = moduł ciemny. */
  modules: boolean[][];
  /**
   * `true` = moduł należy do wzoru funkcji (znajdźka, taktowanie, wyrównanie,
   * format, wersja). Czytnik musi pomijać te moduły, idąc po danych — dlatego
   * mapa jest częścią wyniku, a nie szczegółem implementacji.
   */
  reserved: boolean[][];
  size: number;
  version: number;
  mask: number;
}

/** Koduje tekst (UTF-8) i zwraca macierz modułów. */
export function encodeQr(text: string): QrCode {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = 0;
  for (let candidate = 1; candidate <= MAX_VERSION; candidate += 1) {
    const neededBits = 4 + lengthBits(candidate) + bytes.length * 8;
    if (neededBits <= dataCodewordsFor(candidate) * 8) {
      version = candidate;
      break;
    }
  }
  if (!version) {
    throw new Error(`QR: tekst jest za długi (${bytes.length} B) dla wersji 1–${MAX_VERSION}`);
  }

  const codewords = interleaveWithEcc(buildDataCodewords(bytes, version), version);
  const size = 17 + version * 4;
  const base = newMatrix(size);
  const reserved = newMatrix(size);
  drawFunctionPatterns(base, version, reserved);
  placeData(base, reserved, codewords);

  let best: { matrix: Matrix; mask: number; score: number } | null = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(base, reserved, mask);
    drawFormatAndVersion(candidate, version, mask);
    // Moduły formatu są częścią oceny, ale nie podlegają masce — rysujemy je po
    // nałożeniu maski i oceniamy dopiero teraz.
    const score = penalty(candidate);
    if (!best || score < best.score) best = { matrix: candidate, mask, score };
  }
  return { modules: best!.matrix, reserved, size, version, mask: best!.mask };
}

/**
 * Ścieżka SVG z kodem QR. Rysujemy moduły jako kwadraty w jednej ścieżce —
 * wynik waży kilka kB, skaluje się bez rozmycia i nie wymaga `data:` (CSP).
 */
export function qrSvgPath(code: QrCode): string {
  let path = "";
  for (let row = 0; row < code.size; row += 1) {
    for (let col = 0; col < code.size; col += 1) {
      if (code.modules[row][col]) path += `M${col} ${row}h1v1h-1z`;
    }
  }
  return path;
}
