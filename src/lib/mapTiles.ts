import L from "leaflet";

/**
 * Ciemny wariant mapy bazowej (jak w starej wersji aplikacji): zwykłe kafle
 * OSM przyciemnione raz, przy wczytaniu kafla — bez filtrów CSS na warstwie
 * (kilka dziesiątek kafli z `filter` + `mix-blend-mode` zrzucało stronę
 * do kilku klatek na sekundę przy przesuwaniu mapy).
 */
export const DARK_TILE_FILTER =
  "invert(0.86) hue-rotate(180deg) brightness(1.38) contrast(0.98) saturate(0.86)";

let canvasFilterSupport: boolean | null = null;
const supportsCanvasFilter = () => {
  if (canvasFilterSupport === null) {
    const context = document.createElement("canvas").getContext("2d");
    canvasFilterSupport = Boolean(context && typeof context.filter === "string");
  }
  return canvasFilterSupport;
};

class TintedTileLayer extends L.TileLayer {
  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const size = this.getTileSize();
    const tile = document.createElement("canvas");
    tile.width = size.x;
    tile.height = size.y;

    const context = tile.getContext("2d");
    const tintInCanvas = Boolean(context) && supportsCanvasFilter();
    if (context && !tintInCanvas) {
      // Starsze przeglądarki bez `ctx.filter` dostają filtr tylko na kaflu.
      tile.style.filter = DARK_TILE_FILTER;
    }

    const image = new Image();
    image.crossOrigin = "";
    image.decoding = "async";
    image.onload = () => {
      if (context) {
        if (tintInCanvas) context.filter = DARK_TILE_FILTER;
        context.drawImage(image, 0, 0, size.x, size.y);
        if (tintInCanvas) context.filter = "none";
      }
      done(undefined, tile);
    };
    image.onerror = () => done(new Error("tile load error"), tile);
    image.src = this.getTileUrl(coords);
    return tile;
  }
}

/** Kafle OSM przyciemnione do motywu „dark” — bez filtra CSS na warstwie. */
export const createDarkTileLayer = (url: string, options: L.TileLayerOptions): L.TileLayer =>
  new TintedTileLayer(url, options);
