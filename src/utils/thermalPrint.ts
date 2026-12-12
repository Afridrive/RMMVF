import { apiFetch } from '../services/api';

interface SerialPortLike {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  writable?: {
    getWriter: () => {
      write: (chunk: Uint8Array) => Promise<void>;
      releaseLock: () => void;
    };
  };
}

interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort: () => Promise<SerialPortLike>;
  };
}

export interface ThermalPrintPayload {
  kind: 'RECEIPT' | 'KITCHEN';
  logoUrl?: string;
  paperWidth?: '58mm' | '80mm';
  orderNumber: string;
  tableLabel?: string | null;
  customerName?: string;
  stationLabel?: string;
  notes?: string;
  paymentMethod?: string;
  paymentReference?: string;
  paidAmountXof?: number;
  totalXof?: number;
  items: Array<{
    name: string;
    quantity: number;
    lineTotalXof?: number;
    optionsSummary?: string;
    notes?: string;
  }>;
  sendNetwork?: boolean;
  printerHost?: string;
  printerPort?: number;
}

export interface ThermalPrintResponse {
  ok: boolean;
  mode: 'BROWSER' | 'NETWORK_ESCPOS' | 'WEB_SERIAL';
  paperWidth: '58mm' | '80mm';
  previewText: string;
  base64Bytes: string;
  networkResult: { ok: boolean; bytesSent: number; error?: string } | null;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function supportsWebSerial(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean((navigator as NavigatorWithSerial).serial)
  );
}

export async function printViaWebSerial(bytes: Uint8Array): Promise<void> {
  const nav = navigator as NavigatorWithSerial;
  if (!nav.serial) {
    throw new Error('WebSerial non pris en charge par ce navigateur.');
  }
  const port = await nav.serial.requestPort();
  await port.open({ baudRate: 9600 });
  try {
    const writer = port.writable?.getWriter();
    if (!writer) {
      throw new Error('Port série non accessible en écriture.');
    }
    try {
      await writer.write(bytes);
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close().catch((closeErr) => {
      console.warn('[ThermalPrint] Fermeture port série:', closeErr);
    });
  }
}

interface EscPosLogoRaster {
  widthBytes: number;
  height: number;
  dataBase64: string;
}

async function rasterizeLogoForThermal(
  logoUrl: string,
  paperWidth: '58mm' | '80mm',
): Promise<EscPosLogoRaster> {
  const image = new Image();
  if (!logoUrl.startsWith('data:')) image.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('Le logo ne peut pas être converti pour l’imprimante.'));
    image.src = logoUrl;
  });
  const maxWidth = paperWidth === '58mm' ? 384 : 576;
  const maxHeight = 160;
  const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const widthBytes = Math.ceil(width / 8);
  const canvas = document.createElement('canvas');
  canvas.width = widthBytes * 8;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Conversion du logo impossible.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, height);
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, canvas.width, height).data;
  const raster = new Uint8Array(widthBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const offset = (y * canvas.width + x) * 4;
      const luminance = 0.299 * pixels[offset] + 0.587 * pixels[offset + 1] + 0.114 * pixels[offset + 2];
      if (luminance < 170) raster[y * widthBytes + Math.floor(x / 8)] |= 0x80 >> (x % 8);
    }
  }
  let binary = '';
  for (let i = 0; i < raster.length; i++) binary += String.fromCharCode(raster[i]);
  return { widthBytes, height, dataBase64: window.btoa(binary) };
}

export async function executeThermalPrint(
  payload: ThermalPrintPayload,
): Promise<ThermalPrintResponse & { dispatchedVia: 'NETWORK' | 'WEB_SERIAL' | 'BROWSER' }> {
  const { logoUrl, paperWidth = '80mm', ...printPayload } = payload;
  let logoRaster: EscPosLogoRaster | undefined;
  if (payload.kind === 'RECEIPT' && logoUrl) {
    try {
      logoRaster = await rasterizeLogoForThermal(logoUrl, paperWidth);
    } catch (error) {
      console.warn('[ThermalPrint] Logo non ajouté au ticket thermique:', error);
    }
  }
  const res = await apiFetch<ThermalPrintResponse>('/api/restaurant/print/escpos', {
    method: 'POST',
    body: JSON.stringify({ ...printPayload, ...(logoRaster ? { logoRaster } : {}) }),
  });

  if (res.mode === 'NETWORK_ESCPOS') {
    if (res.networkResult?.ok) {
      return { ...res, dispatchedVia: 'NETWORK' };
    }
    throw new Error(
      res.networkResult?.error ||
        'Impossible de joindre l’imprimante thermique réseau.',
    );
  }

  if (res.mode === 'WEB_SERIAL') {
    if (!supportsWebSerial()) {
      window.print();
      return { ...res, dispatchedVia: 'BROWSER' };
    }
    const bytes = decodeBase64ToBytes(res.base64Bytes);
    await printViaWebSerial(bytes);
    return { ...res, dispatchedVia: 'WEB_SERIAL' };
  }

  window.print();
  return { ...res, dispatchedVia: 'BROWSER' };
}
