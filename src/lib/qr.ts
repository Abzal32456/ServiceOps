import QRCode from "qrcode";

/** A PNG data URL of the QR code for `text` (rendered on the server, no client JavaScript needed). */
export function qrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, { width: 256, margin: 2, errorCorrectionLevel: "M" });
}
