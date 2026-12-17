/** Windows-1251 bytes of a Russian text (Node has a decoder for it, but no encoder): what Excel in Russia writes as "CSV". */
export function encodeCp1251(text: string): Uint8Array {
  const special: Record<number, number> = {
    0x401: 0xa8, // Ё
    0x451: 0xb8, // ё
    0x2116: 0xb9, // №
    0x2014: 0x97, // —
    0x2013: 0x96, // –
    0xab: 0xab, // «
    0xbb: 0xbb, // »
  };
  return Uint8Array.from(text, (ch) => {
    const code = ch.charCodeAt(0);
    if (code < 0x80) return code;
    if (code >= 0x410 && code <= 0x44f) return code - 0x410 + 0xc0;
    const mapped = special[code];
    if (mapped === undefined) throw new Error(`not in windows-1251: ${ch}`);
    return mapped;
  });
}
