/* Ustawia motyw i skalę tekstu PRZED pierwszym renderem (bez mignięcia). */
(function () {
  try {
    var theme = localStorage.getItem("mapplaner.theme") || "dark";
    var scale = localStorage.getItem("mapplaner.textScale") || "default";
    document.documentElement.classList.toggle("dark", theme !== "light");
    document.documentElement.setAttribute("data-text-scale", scale);
  } catch (e) {
    document.documentElement.classList.add("dark");
  }
})();
