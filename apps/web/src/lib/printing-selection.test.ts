import { describe, expect, it } from "vitest";
import { selectPrintings } from "./printing-selection";

const printings = [
  { id: "standard", collectorNumber: "204", finish: "nonfoil", image: "original.jpg" },
  { id: "borderless", collectorNumber: "352", finish: "nonfoil", image: "alternate.jpg" },
  { id: "foil", collectorNumber: "204", finish: "foil", image: "original.jpg" },
  { id: "borderless-foil", collectorNumber: "352", finish: "foil", image: "alternate.jpg" },
  { id: "another-borderless-foil", collectorNumber: "353", finish: "foil", image: "other-art.jpg" },
];

describe("exact printing selection", () => {
  it.each(printings)("selects only $id, preserving its art and finish", (printing) => {
    expect(selectPrintings(printings, printing.id)).toEqual([printing]);
  });

  it("does not substitute another printing for an unknown or different card's ID", () => {
    expect(selectPrintings(printings, "foreign-printing")).toEqual([]);
  });

  it("allows comparing all printings once the exact selection is cleared", () => {
    expect(selectPrintings(printings, null)).toEqual(printings);
  });
});
