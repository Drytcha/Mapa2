import { useState } from "react";
import { loadFavorites } from "../../lib/favorites";
import { EmptyState } from "../UI";

export function FavoritesPanel() {
  const [fav] = useState(loadFavorites);
  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Ulubione</p>
      {fav.stops.length === 0 && fav.lines.length === 0 && fav.buses.length === 0 ? (
        <EmptyState
          title="Nie ma zapisanych ulubionych"
          hint="Dodaj przystanek gwiazdką w panelu przystanku."
        />
      ) : (
        <ul className="flex flex-col gap-1 text-mini">
          {fav.stops.map((s) => (
            <li key={s}>Przystanek: {s}</li>
          ))}
          {fav.lines.map((l) => (
            <li key={l}>Linia: {l}</li>
          ))}
          {fav.buses.map((b) => (
            <li key={b}>Autobus: {b}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
