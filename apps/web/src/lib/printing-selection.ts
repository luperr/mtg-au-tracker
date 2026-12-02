/** A printing ID identifies its set, collector number, art, treatment and finish. */
export function selectPrintings<T extends { id: string }>(printings: T[], printingId: string | null): T[] {
  return printingId === null ? printings : printings.filter((p) => p.id === printingId);
}
