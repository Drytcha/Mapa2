/**
 * Kopiowanie tekstu do schowka — z awaryjną ścieżką dla przeglądarek, które
 * blokują `navigator.clipboard` (brak HTTPS, starszy Safari, tryb prywatny,
 * dokument w iframe bez zgody). Wtedy zostaje ukryta `textarea` +
 * `document.execCommand("copy")`.
 *
 * Wydzielone z `MapPlanerApp`, żeby ekran błędu i inne miejsca nie duplikowały
 * tej samej logiki.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      return copied;
    } catch {
      return false;
    }
  }
}
