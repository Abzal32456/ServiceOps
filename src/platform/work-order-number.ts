/** "WO-0001". The sequence is per organization; numbers past 9999 simply grow (WO-10000). */
export function formatWorkOrderNumber(seq: number): string {
  return `WO-${String(seq).padStart(4, "0")}`;
}
