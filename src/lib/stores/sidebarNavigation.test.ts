import { describe, it, expect } from "vitest";
import {
  ADDRESSABLE_VIEWS,
  VIEW_TO_PATH,
  canAccessView,
  startViewForRole,
  viewFromPath,
} from "./sidebarNavigation";

describe("sidebarNavigation — routing i role", () => {
  it("viewFromPath rozpoznaje ścieżki także z base '/Mapa2'", () => {
    expect(viewFromPath("/planista")).toBe("planner");
    expect(viewFromPath("/Mapa2/planista")).toBe("planner");
    expect(viewFromPath("/kursowki")).toBe("kursowki");
    expect(viewFromPath("/Mapa2/nowe-trasy")).toBe("newRoutes");
    expect(viewFromPath("/Mapa2/nowe-trasy/abc123")).toBe("newRoutes");
    expect(viewFromPath("/")).toBeNull();
    expect(viewFromPath("/nieznany")).toBeNull();
  });

  it("VIEW_TO_PATH jest odwracalne względem ADDRESSABLE_VIEWS", () => {
    for (const [view, path] of Object.entries(VIEW_TO_PATH)) {
      expect(ADDRESSABLE_VIEWS[path]).toBe(view);
    }
  });

  it("canAccessView: planista i analityka tylko dla planisty, kilometraż dla dyspozytora", () => {
    expect(canAccessView("planner", "planner")).toBe(true);
    expect(canAccessView("planner", "dispatcher")).toBe(false);
    expect(canAccessView("planner", "traveler")).toBe(false);
    expect(canAccessView("analytics", "traveler")).toBe(false);
    expect(canAccessView("mileage", "dispatcher")).toBe(true);
    expect(canAccessView("mileage", "traveler")).toBe(false);
    expect(canAccessView("home", "traveler")).toBe(true);
    expect(canAccessView("settings", "traveler")).toBe(true);
  });

  it("canAccessView: nowe trasy (zamknięta baza) wyłącznie dla planisty", () => {
    expect(canAccessView("newRoutes", "planner")).toBe(true);
    expect(canAccessView("newRoutes", "dispatcher")).toBe(false);
    expect(canAccessView("newRoutes", "traveler")).toBe(false);
  });

  it("startViewForRole: pasażer zaczyna od mapy, planista od planera, dyspozytor od kilometrażu", () => {
    expect(startViewForRole("traveler")).toBe("home");
    expect(startViewForRole("planner")).toBe("planner");
    expect(startViewForRole("dispatcher")).toBe("mileage");
  });
});
