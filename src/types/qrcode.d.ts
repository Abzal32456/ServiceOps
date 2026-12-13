// Minimal typing for the one function we use. `qrcode` ships no types, and adding @types/qrcode
// would be a second dependency for a single call (see README, Dependencies).
declare module "qrcode" {
  interface QRCodeStatic {
    toDataURL(
      text: string,
      options?: { width?: number; margin?: number; errorCorrectionLevel?: "L" | "M" | "Q" | "H" },
    ): Promise<string>;
  }
  const QRCode: QRCodeStatic;
  export default QRCode;
}
