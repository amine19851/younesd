# Hardware & Thermal Printing Audit (DISCOVERY-1)

## 1. Receipt Rendering Architecture

The system provides two parallel receipt rendering pipelines [CONFIRMED src/core/hardware/printerService.ts:34-48]:

1. **Browser System Print Dialog (`printMode = 'browser'`):**
   - Renders receipt HTML DOM into an iframe or hidden print window.
   - Calls `window.print()`. Relies entirely on the Windows print spooler and installed printer driver.
   - **Offline Capability:** Fully functional offline.
   - **Arabic Handling:** Clean and accurate because the browser layout engine (Blink/Chromium) handles bidirectional text shaping (RTL) and Arabic glyph rendering natively.
2. **Direct Thermal ESC/POS Byte Stream (`printMode = 'escpos_network'` / `'escpos_usb'`):**
   - Generates raw ESC/POS binary command streams via `EscposBuilder` in [src/core/hardware/escpos.ts:39](file:///d:/SuperPOS_home/src/core/hardware/escpos.ts#L39).
   - Base64-encoded and transmitted via `POST /api/hardware/print`.
   - Backend opens raw TCP socket `net.Socket()` and streams bytes directly to printer IP on port 9100 [CONFIRMED server/routes/hardwareRoutes.js:97-150].

---

## 2. Arabic Text & Encoding Defect on Thermal Printers

- **Critical Architectural Flaw in ESC/POS Generator:**
  In [src/core/hardware/escpos.ts:101-106](file:///d:/SuperPOS_home/src/core/hardware/escpos.ts#L101-L106):
  ```typescript
  text(str: string): this {
    if (!str) return this;
    const bytes = this.encoder.encode(str); // Uses UTF-8 TextEncoder
    return this.raw(bytes);
  }
  ```
- **The Problem:**
  - Standard thermal receipt printers (Epson, Xprinter, Rongta, Bixolon, Star) **do not support raw multi-byte UTF-8 Arabic text**. They require hardware code pages (e.g. Code Page 864, Windows-1256, or ISO-8859-6).
  - Even with a supported code page, ESC/POS hardware does not perform Arabic glyph contextual shaping (joining isolated letters: `ل` + `ا` + `ب` $\rightarrow$ `لاب`) or Right-to-Left bidirectional reordering.
  - **Real World Outcome:** When sending direct ESC/POS network prints, receipts on thermal printers print inverted, disconnected Arabic characters (e.g. `ﺕ ﺎ ﻣ ﻮ ﻠ ﻌ ﻣ`) or illegible question marks / gibberish.
- **Industry Solution:**
  Either render the receipt into an in-memory HTML canvas and stream black-and-white 1-bit raster graphics (`GS v 0`), or rely on Windows Printer Drivers via the browser/system spooler.

---

## 3. Peripherals & Protocol Matrix

| Hardware Peripheral               | Interface / Protocol                               | Implementation Location                                                                                                                                          | Verified Status                                       | Offline Ready?  |
| :-------------------------------- | :------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------- | :-------------- |
| **Network Thermal Printer**       | TCP Raw Socket (Port 9100)                         | [server/routes/hardwareRoutes.js:97](file:///d:/SuperPOS_home/server/routes/hardwareRoutes.js#L97)                                                               | **WORKS** (Proxy TCP socket)                          | Yes (Local LAN) |
| **USB Thermal Printer**           | WebUSB (`navigator.usb`)                           | [src/core/hardware/printerService.ts:101](file:///d:/SuperPOS_home/src/core/hardware/printerService.ts#L101)                                                     | **PARTIAL** (Falls back to browser print)             | Yes             |
| **Cash Drawer Kick**              | RJ-11 / RJ-12 via Printer (`\x1B\x70\x00\x19\xFA`) | [escpos.ts:29](file:///d:/SuperPOS_home/src/core/hardware/escpos.ts#L29), [hardwareRoutes.js:153](file:///d:/SuperPOS_home/server/routes/hardwareRoutes.js#L153) | **WORKS** (Pin 2 and Pin 5 pulses)                    | Yes             |
| **Barcode Scanner (Laser)**       | USB Keyboard Wedge (HID)                           | [useBarcodeScanner.ts:24](file:///d:/SuperPOS_home/src/hooks/useBarcodeScanner.ts#L24)                                                                           | **WORKS** (High-speed key buffer)                     | Yes             |
| **Camera Barcode Scanner**        | WebRTC Camera / `Html5Qrcode`                      | [BarcodeScannerModal.tsx:39](file:///d:/SuperPOS_home/src/shared/components/BarcodeScannerModal.tsx#L39)                                                         | **WORKS**                                             | Yes             |
| **Scale Barcode Reader**          | EAN-13 Variable Weight (Prefix 20-29)              | [scaleBarcode.ts:40](file:///d:/SuperPOS_home/src/shared/utils/scaleBarcode.ts#L40)                                                                              | **WORKS** (Weight in grams converted to KG)           | Yes             |
| **Customer Display (2nd Screen)** | Dual Window / `BroadcastChannel`                   | [CustomerDisplay.tsx:15](file:///d:/SuperPOS_home/src/components/CustomerDisplay.tsx#L15)                                                                        | **WORKS** (Secondary 800x600 window)                  | Yes             |
| **Receipt QR Code**               | Text-based or canvas QR                            | `qrcode.react` package in UI                                                                                                                                     | **WORKS** in Browser print; omitted in direct ESC/POS | Yes             |
| **Store Logo**                    | Monochrome Bitmap / Image                          | `showLogoOnInvoice` is dead; not rendered in direct ESC/POS                                                                                                      | **DEAD** in ESC/POS; works in HTML print              | Yes             |

---

## 4. Scale & Variable Weight Barcode Specifications

- **Format Supported:** EAN-13 barcodes with 2-digit country/in-store prefixes `20` through `29` [CONFIRMED scaleBarcode.ts:60].
  - Structure: `PP IIIII WWWWW C`
  - `PP`: Prefix (`20` - `29`).
  - `IIIII`: 5-digit PLU or product identifier.
  - `WWWWW`: 5-digit weight in grams (`00500` = 0.500 kg; `01250` = 1.250 kg).
  - `C`: Standard modulo 10 checksum digit.
- **Price-Embedded Barcodes:** **NOT SUPPORTED**. The parser assumes the 5-digit payload is strictly weight in grams; barcodes encoding price (common in butcheries) cannot be parsed.
