import {
  parseImportPayload,
  type ImportColumnMapping,
  type ImportEntityType,
  type ImportWorkerRequest,
  type ImportWorkerResponse,
  type ParsedImportDataset,
  type ParseImportPayload,
} from './importFileParser';

export interface ParseImportFileOptions {
  file: File;
  kind: 'csv' | 'excel';
  activeTab: ImportEntityType;
  sheetName?: string;
  existingBarcodes: string[];
  existingPhones: string[];
  columnMapping?: ImportColumnMapping;
  createWorker?: () => Worker;
}

let nextWorkerRequestId = 1;

async function readFileAsTextUtf8(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    reader.readAsText(file, 'UTF-8');
  });
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر قراءة ملف Excel'));
      }
    };
    reader.onerror = () => reject(new Error('تعذر قراءة ملف Excel'));
    reader.readAsArrayBuffer(file);
  });
}

async function buildPayload(options: ParseImportFileOptions): Promise<ParseImportPayload> {
  if (options.kind === 'csv') {
    const text = await readFileAsTextUtf8(options.file);
    return {
      kind: 'csv',
      text,
      activeTab: options.activeTab,
      existingBarcodes: options.existingBarcodes,
      existingPhones: options.existingPhones,
      ...(options.columnMapping ? { columnMapping: options.columnMapping } : {}),
    };
  }
  const buffer = await readFileAsArrayBuffer(options.file);
  return {
    kind: 'excel',
    buffer,
    activeTab: options.activeTab,
    sheetName: options.sheetName,
    existingBarcodes: options.existingBarcodes,
    existingPhones: options.existingPhones,
    ...(options.columnMapping ? { columnMapping: options.columnMapping } : {}),
  };
}

function runWorkerParse(worker: Worker, payload: ParseImportPayload): Promise<ParsedImportDataset> {
  const requestId = nextWorkerRequestId++;
  return new Promise<ParsedImportDataset>((resolve, reject) => {
    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      if (typeof worker.terminate === 'function') {
        worker.terminate();
      }
    };

    worker.onmessage = (event: MessageEvent<ImportWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.id !== requestId) return;
      cleanup();
      if (msg.ok && msg.result) {
        resolve(msg.result);
      } else {
        reject(new WorkerDomainError(msg.error || 'تعذر قراءة الملف'));
      }
    };

    worker.onerror = () => {
      cleanup();
      reject(new WorkerTransportError('تعذر تشغيل معالج الملف في الخلفية'));
    };

    const req: ImportWorkerRequest = { id: requestId, payload };
    if (payload.buffer) {
      worker.postMessage(req, [payload.buffer]);
    } else {
      worker.postMessage(req);
    }
  });
}

class WorkerDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerDomainError';
  }
}

class WorkerTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerTransportError';
  }
}

/**
 * Parses CSV/Excel import files off the main thread in a dedicated Web Worker when supported,
 * and falls back cleanly to synchronous in-process parsing in jsdom or restricted runtimes.
 */
export async function parseImportFileAsync(
  options: ParseImportFileOptions
): Promise<ParsedImportDataset> {
  const canUseWorker = typeof Worker !== 'undefined' || typeof options.createWorker === 'function';

  if (!canUseWorker) {
    const payload = await buildPayload(options);
    return parseImportPayload(payload);
  }

  let worker: Worker | null = null;
  try {
    if (options.createWorker) {
      worker = options.createWorker();
    } else {
      const { default: ImportParserWorker } = await import('../workers/importParser.worker?worker');
      worker = new ImportParserWorker();
    }
    const payload = await buildPayload(options);
    return await runWorkerParse(worker, payload);
  } catch (err: unknown) {
    if (worker && typeof worker.terminate === 'function') {
      worker.terminate();
    }
    if (err instanceof WorkerDomainError) {
      throw new Error(err.message);
    }
    // Worker load, instantiation, or runtime transport errors fall back safely to synchronous parse
    const fallbackPayload = await buildPayload(options);
    return parseImportPayload(fallbackPayload);
  }
}
