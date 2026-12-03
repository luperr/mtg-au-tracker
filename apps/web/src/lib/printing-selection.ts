/** Resolve an exact printing without substituting another card, art or finish. */
export function resolvePrinting<T extends { id: string }>(printings: T[], printingId: string | null): T | null {
  return printings.find((printing) => printing.id === printingId) ?? null;
}
