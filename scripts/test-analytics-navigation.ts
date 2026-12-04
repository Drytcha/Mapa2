import assert from "node:assert/strict";
import { analyticsPath, analyticsUrl, isAnalyticsPath } from "../src/lib/analyticsNavigation";
import {
  readAnalyticsPreferences,
  saveAnalyticsPreferences,
  type AnalyticsPreferences,
} from "../src/lib/analyticsPreferences";

assert.equal(analyticsPath("/"), "/analitycs");
assert.equal(analyticsPath("/Mapa2/"), "/Mapa2/analitycs");
assert.ok(isAnalyticsPath("/Mapa2/analitycs/", "/Mapa2/"));
assert.ok(!isAnalyticsPath("/Mapa2/analitycs-other", "/Mapa2/"));
assert.equal(
  analyticsUrl("https://example.test/Mapa2/?x=1#hash", "/Mapa2/", true),
  "/Mapa2/analitycs?x=1#hash",
);
assert.equal(
  analyticsUrl("https://example.test/Mapa2/analitycs?x=1#hash", "/Mapa2/", false),
  "/Mapa2/?x=1#hash",
);
let item = "";
const storage = {
  getItem: () => item,
  setItem: (_key: string, value: string) => {
    item = value;
  },
};
const prefs: AnalyticsPreferences = {
  tab: "history",
  daysRange: 7,
  fromDate: "2026-11-20",
  toDate: "2026-11-26",
  fromHour: 6,
  toHour: 9,
  hourPreset: "morning",
  selectedLine: "18",
  selectedHistoryVehicle: "13",
  selectedHour: 7,
};
saveAnalyticsPreferences(storage, prefs);
const restored = readAnalyticsPreferences(storage, Date.parse("2026-12-02T12:00:00Z"));
assert.deepEqual(restored, { ...prefs, fromDate: "2026-11-26", toDate: "2026-12-02" });
saveAnalyticsPreferences(storage, {
  ...prefs,
  daysRange: null,
  fromDate: "2026-11-20",
  toDate: "2026-11-26",
});
assert.equal(
  readAnalyticsPreferences(storage, Date.parse("2026-12-02T12:00:00Z"))?.fromDate,
  "2026-11-20",
);
item = "{invalid";
assert.equal(readAnalyticsPreferences(storage), null);
assert.equal(
  readAnalyticsPreferences({
    getItem: () => {
      throw new Error("blocked");
    },
  }),
  null,
);
console.log("OK: adres analityki i przywracanie filtrów");
