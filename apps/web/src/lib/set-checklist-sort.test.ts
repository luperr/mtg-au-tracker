import { describe, expect, it } from "vitest";
import type { SetCard } from "./set-catalog.js";
import { orderChecklist, type ChecklistSort, type SortDirection } from "./set-checklist-sort.js";

function card(collectorNumber: string, name: string, rarity: string, colours: string[], typeLine: string, flavorName: string | null = null): SetCard {
  return { collectorNumber, name, flavorName, rarity, colours, typeLine, imageUri: null };
}

const cards = [
  card("1", "Zeta", "common", [], "Land"),
  card("2", "Beta", "rare", ["U"], "Instant"),
  card("8", "Alpha", "mythic", ["U", "W"], "Creature — Human"),
  card("10", "Alpha", "rare", ["W", "U"], "Creature — Human"),
  card("11", "Gamma", "unknown", ["W"], "Artifact"),
];

function numbers(sort: ChecklistSort, direction: SortDirection = "asc", prices = new Map<string, number>()) {
  return orderChecklist(cards, sort, direction, prices).map((entry) => entry.collectorNumber);
}

describe("set checklist sorting", () => {
  it("preserves Scryfall collector order and sorts names and types with stable collector ties", () => {
    expect(numbers("collector")).toEqual(["1", "2", "8", "10", "11"]);
    expect(numbers("name")).toEqual(["8", "10", "2", "11", "1"]);
    expect(numbers("type", "desc")).toEqual(["1", "2", "8", "10", "11"]);
  });

  it("sorts rarity in game order and leaves unknown rarities at the end", () => {
    expect(numbers("rarity")).toEqual(["1", "10", "2", "8", "11"]);
    expect(numbers("rarity", "desc")).toEqual(["8", "10", "2", "1", "11"]);
  });

  it("groups printed colours canonically regardless of their order in the feed", () => {
    expect(numbers("colour")).toEqual(["1", "11", "2", "8", "10"]);
  });

  it("compares numeric prices and leaves entries with no price last in either direction", () => {
    const prices = new Map([["1", 10], ["2", 0.2], ["10", 2]]);
    expect(numbers("price", "asc", prices)).toEqual(["2", "10", "1", "8", "11"]);
    expect(numbers("price", "desc", prices)).toEqual(["1", "10", "2", "8", "11"]);
  });

  it("sorts by the name shown, so a reskin files under its printed name", () => {
    // Oracle name "Zeta" would sort last; the printing is named "Alpha Reborn", so it sorts first.
    const reskins = [
      card("1", "Zeta", "common", [], "Land", "Alpha Reborn"),
      card("2", "Beta", "rare", [], "Instant"),
    ];
    expect(orderChecklist(reskins, "name", "asc", new Map()).map((entry) => entry.collectorNumber)).toEqual(["1", "2"]);
    expect(orderChecklist(reskins, "name", "desc", new Map()).map((entry) => entry.collectorNumber)).toEqual(["2", "1"]);
  });
});
