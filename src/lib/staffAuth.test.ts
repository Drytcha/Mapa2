import { describe, expect, it } from "vitest";
import { authenticateStaffCredentials } from "./staffAuth";

describe("authenticateStaffCredentials — logowanie służbowe (wzór 2f961fc)", () => {
  it("login planisty otwiera panel planisty", () => {
    expect(authenticateStaffCredentials("admin", "mzk007#")).toBe("planner");
  });

  it("login dyspozytora otwiera widok dyspozytora", () => {
    expect(authenticateStaffCredentials("dyspo", "mzkdysp20")).toBe("dispatcher");
  });

  it("login jest obcinany z białych znaków", () => {
    expect(authenticateStaffCredentials("  admin  ", "mzk007#")).toBe("planner");
  });

  it("błędne hasło jest odrzucane", () => {
    expect(authenticateStaffCredentials("admin", "zle")).toBeNull();
    expect(authenticateStaffCredentials("dyspo", "admin")).toBeNull();
  });

  it("nieznany login jest odrzucany", () => {
    expect(authenticateStaffCredentials("gość", "mzk007#")).toBeNull();
    expect(authenticateStaffCredentials("", "")).toBeNull();
  });
});
