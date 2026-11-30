import { describe, expect, it } from "vitest";
import { firstName, greeting } from "./Welcome";

describe("welcome", () => {
  it("takes the first name from a display name or an email", () => {
    expect(firstName("Dana Levi")).toBe("Dana");
    expect(firstName("dana.levi@ridenest.example")).toBe("Dana");
    expect(firstName(null)).toBe("");
  });
  it("greets by local hour", () => {
    expect(greeting(8)).toBe("Good morning");
    expect(greeting(14)).toBe("Good afternoon");
    expect(greeting(21)).toBe("Good evening");
  });
});
