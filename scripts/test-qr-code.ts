/**
 * Strażnik generatora kodów QR (`src/lib/qrCode.ts`).
 *
 * Kod QR jest jedyną drogą do trasy dla kogoś, kto nie dostał linku — a błąd
 * w nim jest niewidoczny: kod wygląda jak kod, tylko telefon go nie czyta.
 * Dlatego test nie sprawdza „czy wygląda”, ale czy da się z niego odczytać
 * treść: zdejmuje maskę, idzie zygzakiem po modułach, składa bajty i parsuje
 * nagłówek trybu bajtowego. Do tego pilnuje stałych z normy (bity formatu
 * i wersji), bo to najczęstsze miejsce pomyłki przy własnej implementacji.
 */
import assert from "node:assert/strict";
import jsQR from "jsqr";
import { encodeQr, qrSvgPath, type QrCode } from "../src/lib/qrCode";
import {
  drawPdfQrCode,
  getPdfQrPlacement,
  PDF_QR_CODE_SIZE_MM,
  PDF_QR_RESERVE_MM,
  type PdfQrDocument,
} from "../src/lib/pdfQrCode";

/** Wartości informacji formatu (poziom L, maski 0–7) wg ISO/IEC 18004. */
const FORMAT_BITS = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];
/** Informacja wersji dla v7 — 18 bitów BCH. */
const VERSION_BITS_V7 = 0x07c94;

const code = (text: string) => encodeQr(text);

// 1. Wymiary i wzory funkcji: bez nich czytnik nie znajdzie kodu.
for (const text of ["A", "https://drytcha.github.io/Mapa2/nowe-trasy/7K3M9QXB2T4A"]) {
  const qr = code(text);
  assert.equal(qr.size, 17 + qr.version * 4, "rozmiar = 17 + 4·wersja");
  // Znajdźki 7×7 w trzech narożnikach (z jasną obwódką).
  const finder = (row: number, col: number) => {
    for (let dr = 0; dr < 7; dr += 1) {
      for (let dc = 0; dc < 7; dc += 1) {
        const edge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        assert.equal(qr.modules[row + dr][col + dc], edge || core, "wzór znajdźki");
      }
    }
  };
  finder(0, 0);
  finder(0, qr.size - 7);
  finder(qr.size - 7, 0);
  // Taktowanie: naprzemienne moduły w wierszu i kolumnie 6.
  for (let i = 8; i < qr.size - 8; i += 1) {
    assert.equal(qr.modules[6][i], i % 2 === 0, "taktowanie w wierszu 6");
    assert.equal(qr.modules[i][6], i % 2 === 0, "taktowanie w kolumnie 6");
  }
  // Ciemny moduł nad lewą znajdźką.
  assert.equal(qr.modules[qr.size - 8][8], true, "ciemny moduł (size-8, 8)");
}

// 2. Bity formatu: odczyt obu kopii musi dać tę samą, poprawną wartość.
function formatFromMatrix(qr: QrCode): number {
  const bits: number[] = [];
  for (let i = 0; i <= 5; i += 1) bits.push(Number(qr.modules[i][8]));
  bits.push(Number(qr.modules[7][8]));
  bits.push(Number(qr.modules[8][8]));
  bits.push(Number(qr.modules[8][7]));
  for (let i = 9; i < 15; i += 1) bits.push(Number(qr.modules[8][14 - i]));
  // Standard numeruje bity od najmłodszego (b0..b14).
  return bits.reduce((acc, bit, index) => acc | (bit << index), 0);
}
function formatFromSecondCopy(qr: QrCode): number {
  const bits: number[] = [];
  for (let i = 0; i < 8; i += 1) bits.push(Number(qr.modules[8][qr.size - 1 - i]));
  for (let i = 8; i < 15; i += 1) bits.push(Number(qr.modules[qr.size - 15 + i][8]));
  return bits.reduce((acc, bit, index) => acc | (bit << index), 0);
}
for (const text of [
  "A",
  "https://drytcha.github.io/Mapa2/nowe-trasy/7K3M9QXB2T4A",
  "x".repeat(60),
]) {
  const qr = code(text);
  const first = formatFromMatrix(qr);
  assert.equal(first, formatFromSecondCopy(qr), "obie kopie informacji formatu są identyczne");
  assert.equal(first, FORMAT_BITS[qr.mask], `format dla maski ${qr.mask} zgodny z normą`);
}

// 3. Informacja wersji (tylko v7+), w obu kopiach.
{
  const qr = code("x".repeat(150));
  assert.ok(qr.version >= 7, "próbka musi wymagać wersji 7+");
  const expected = versionBits(qr.version);
  const readCopy = (bitAt: (index: number) => boolean) => {
    let read = 0;
    for (let i = 0; i < 18; i += 1) read |= Number(bitAt(i)) << i;
    return read;
  };
  const first = readCopy((i) => qr.modules[Math.floor(i / 3)][qr.size - 11 + (i % 3)]);
  const second = readCopy((i) => qr.modules[qr.size - 11 + (i % 3)][Math.floor(i / 3)]);
  assert.equal(first, expected, "informacja wersji (kopia 1)");
  assert.equal(second, expected, "informacja wersji (kopia 2)");
  // Wersja 7 ma wartość stałą — kontrola niezależna od implementacji.
  if (qr.version === 7) assert.equal(first, VERSION_BITS_V7, "wersja 7 wg normy");
}
function versionBits(version: number): number {
  let value = version << 12;
  const generator = 0b1111100100101;
  for (let i = 17; i >= 12; i -= 1) if ((value >> i) & 1) value ^= generator << (i - 12);
  return (version << 12) | value;
}

// 4. Odczyt zwrotny treści: zdejmij maskę i przejdź zygzakiem jak czytnik.
const MASKS: Array<(row: number, col: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function readCodewords(qr: QrCode): number[] {
  const maskFn = MASKS[qr.mask];
  const bits: number[] = [];
  let upward = true;
  for (let col = qr.size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < qr.size; step += 1) {
      const row = upward ? qr.size - 1 - step : step;
      for (let k = 0; k < 2; k += 1) {
        const target = col - k;
        // Moduły wzorów funkcji pomijamy — mapa pochodzi z enkodera, a jej
        // poprawność pilnuje krok 1 (znajdźki, taktowanie, ciemny moduł).
        if (qr.reserved[row][target]) continue;
        bits.push(Number(qr.modules[row][target] !== maskFn(row, target)));
      }
    }
    upward = !upward;
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    codewords.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  }
  return codewords;
}

/** Dekoduje tryb bajtowy z pojedynczego bloku (wersje 1–5 mają jeden blok). */
function decodeByteMode(qr: QrCode): string {
  const codewords = readCodewords(qr);
  const bytes: number[] = [];
  const bitAt = (index: number) => (codewords[index >> 3] >> (7 - (index & 7))) & 1;
  let cursor = 0;
  const take = (length: number) => {
    let value = 0;
    for (let i = 0; i < length; i += 1) value = (value << 1) | bitAt(cursor + i);
    cursor += length;
    return value;
  };
  assert.equal(take(4), 0b0100, "nagłówek trybu bajtowego");
  const length = take(qr.version <= 9 ? 8 : 16);
  for (let i = 0; i < length; i += 1) bytes.push(take(8));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const roundTrip = [
  "https://drytcha.github.io/Mapa2/nowe-trasy/7K3M9QXB2T4A",
  "https://drytcha.github.io/Mapa2/nowe-trasy/9XQ4T7BM2K3P?utm=qr&linia=30",
  "A",
  "Zażółć gęślą jaźń — trasa 30",
];
for (const text of roundTrip) {
  const qr = code(text);
  assert.ok(qr.version <= 5, `próbka „${text.slice(0, 20)}” mieści się w jednym bloku`);
  assert.equal(decodeByteMode(qr), text, "odczyt zwrotny treści");
}

// 5. SVG: liczba kwadratów w ścieżce = liczba ciemnych modułów.
{
  const qr = code("https://drytcha.github.io/Mapa2/nowe-trasy/7K3M9QXB2T4A");
  const dark = qr.modules.flat().filter(Boolean).length;
  assert.equal(
    qrSvgPath(qr).match(/M/g)?.length,
    dark,
    "ścieżka SVG pokrywa wszystkie ciemne moduły",
  );
}

// 6. Za długi tekst musi zawieść głośno, a nie wygenerować nieczytelny kod.
assert.throws(() => code("x".repeat(400)), /za długi/, "zbyt długi tekst rzuca błąd");

/*
 * 7. Odczyt niezależnym dekoderem (`jsqr`).
 *
 * Testy wyżej sprawdzają normę moim własnym kodem, więc wspólny błąd w obu
 * miejscach przeszedłby niezauważony. Tutaj kod jest rasteryzowany do pikseli
 * i czytany cudzym dekoderem — tak jak zrobi to telefon po zeskanowaniu QR.
 */
const scale = 8;
const quietZone = 4;
function decodeWithJsQr(qr: QrCode): string | null {
  const side = (qr.size + quietZone * 2) * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let row = 0; row < qr.size; row += 1) {
    for (let col = 0; col < qr.size; col += 1) {
      if (!qr.modules[row][col]) continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const index =
            (((row + quietZone) * scale + dy) * side + (col + quietZone) * scale + dx) * 4;
          pixels[index] = 0;
          pixels[index + 1] = 0;
          pixels[index + 2] = 0;
        }
      }
    }
  }
  return jsQR(pixels, side, side)?.data ?? null;
}

for (const text of [
  "https://drytcha.github.io/Mapa2/nowe-trasy/7K3M9QXB2T4A",
  "https://drytcha.github.io/Mapa2/nowe-trasy/9XQ4T7BM2K3P?utm=qr&linia=30",
  "A",
  "Linia 30: Wałbrzych → Świebodzice",
  "Zażółć gęślą jaźń — trasa 30",
]) {
  const qr = code(text);
  assert.equal(decodeWithJsQr(qr), text, `niezależny dekoder czyta „${text.slice(0, 32)}”`);
}

/*
 * 8. PDF: QR ma zarezerwowany blok poniżej listy i zachowuje odstęp ciszy.
 * Sprawdzamy geometrię i liczbę prostokątów, zamiast tylko wyglądu kodu.
 */
{
  const bottomEdge = 262;
  const placement = getPdfQrPlacement(190, bottomEdge);
  assert.equal(placement.x, 190 - PDF_QR_CODE_SIZE_MM);
  const secondColumnPlacement = getPdfQrPlacement(107, bottomEdge, "left");
  assert.equal(secondColumnPlacement.x, 107, "QR jest w lewej krawędzi drugiej kolumny");
  assert.equal(secondColumnPlacement.y, bottomEdge - PDF_QR_RESERVE_MM);
  assert.equal(placement.y, bottomEdge - PDF_QR_RESERVE_MM);
  assert.ok(placement.y + placement.size < placement.captionBaseline);
  assert.ok(placement.captionBaseline < 276, "podpis nie nachodzi na numer strony");

  const pdfCode = encodeQr("https://example.test/nowe-trasy/?slug=7K3M9QXB2T4A");
  const rects: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    style?: string;
  }> = [];
  const fakeDocument: PdfQrDocument = {
    setFillColor() {},
    setDrawColor() {},
    setLineWidth() {},
    rect(x, y, width, height, style) {
      rects.push({ x, y, width, height, style });
    },
  };
  drawPdfQrCode(fakeDocument, pdfCode, placement);
  const darkCount = pdfCode.modules.flat().filter(Boolean).length;
  assert.equal(rects.length, darkCount + 2, "tło, moduły i obramowanie są rysowane osobno");
  const moduleSize = placement.size / (pdfCode.size + 8);
  for (const rect of rects.slice(1, -1)) {
    assert.ok(rect.x >= placement.x + 4 * moduleSize);
    assert.ok(rect.y >= placement.y + 4 * moduleSize);
    assert.ok(rect.x + rect.width <= placement.x + placement.size - 4 * moduleSize + 1e-8);
    assert.ok(rect.y + rect.height <= placement.y + placement.size - 4 * moduleSize + 1e-8);
  }
}

console.log("OK: kod QR generuje się zgodnie z normą i daje się odczytać zwrotnie");
