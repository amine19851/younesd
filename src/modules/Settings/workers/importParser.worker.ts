import {
  parseImportPayload,
  type ImportWorkerRequest,
  type ImportWorkerResponse,
} from '../utils/importFileParser';

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ImportWorkerRequest>) => void) | null;
  postMessage: (message: ImportWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<ImportWorkerRequest>) => {
  const req = event.data;
  try {
    const result = parseImportPayload(req.payload);
    workerScope.postMessage({ id: req.id, ok: true, result });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'تعذر قراءة الملف';
    workerScope.postMessage({ id: req.id, ok: false, error: message });
  }
};
