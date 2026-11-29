export const imageOcrAssetPath = '/ocr-assets/tesseract-7.0.0/';
export const maxImageBytes = 8_000_000;
export const maxExtractedTextLength = 24_000;
export const ocrLanguages = Object.freeze({
  English: 'eng',
  Spanish: 'spa',
  French: 'fra',
  German: 'deu',
  Portuguese: 'por',
  Hindi: 'hin',
  Kannada: 'kan',
  Tamil: 'tam',
});

export function defaultOcrLanguage(source, nativeLanguage) {
  if (Object.hasOwn(ocrLanguages, source)) return ocrLanguages[source];
  return Object.hasOwn(ocrLanguages, nativeLanguage) ? ocrLanguages[nativeLanguage] : ocrLanguages.English;
}

export async function validateOcrImage(file) {
  if (file.size > maxImageBytes) throw new Error('Choose an image up to 8 MB.');
  const png = /\.png$/i.test(file.name);
  const jpeg = /\.jpe?g$/i.test(file.name);
  if (!png && !jpeg) throw new Error('Choose a PNG or JPEG image.');

  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const matches = png
    ? [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value)
    : bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!matches) throw new Error('The file does not match its PNG or JPEG format.');
}

const progressLabels = {
  'loading tesseract core': 'Loading OCR engine',
  'initializing tesseract': 'Starting OCR engine',
  'loading language traineddata': 'Loading OCR language data',
  'initializing api': 'Preparing OCR',
  'recognizing text': 'Reading image text',
};

function workerStep(worker, action, payload, signal, onProgress, transfer = []) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = (callback, value) => {
      signal.removeEventListener('abort', abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      callback(value);
    };
    const abort = () => finish(reject, signal.reason);
    const fail = event => {
      event?.preventDefault();
      const message = action === 'recognize'
        ? 'OCR could not read this image. Try a clearer PNG or JPEG.'
        : 'Browser OCR could not load. Try again or reload the page.';
      finish(reject, new Error(message));
    };
    worker.onerror = worker.onmessageerror = fail;
    worker.onmessage = ({ data: message }) => {
      if (message?.jobId !== action) return;
      if (message.status === 'resolve') finish(resolve, message.data);
      else if (message.status === 'reject') fail();
      else if (message.status === 'progress') {
        const { status, progress } = message.data;
        if (Object.hasOwn(progressLabels, status)) onProgress?.(progressLabels[status], progress);
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      worker.postMessage({ workerId: 'image-ocr', jobId: action, action, payload }, transfer);
    } catch {
      fail();
    }
  });
}

export async function createImageOcrWorker(languages, { signal, onProgress, WorkerClass = globalThis.Worker }) {
  const supported = Object.values(ocrLanguages);
  const codes = [...new Set(languages.filter(Boolean))];
  if (!codes.length || codes.some(code => !supported.includes(code))) throw new Error('Choose a supported OCR language.');
  if (typeof WorkerClass !== 'function' || typeof WebAssembly !== 'object') throw new Error('Browser OCR needs Web Workers and WebAssembly.');

  signal.throwIfAborted();
  onProgress?.('Loading OCR engine');
  const assets = new URL(imageOcrAssetPath, import.meta.url);
  let worker;
  try {
    worker = new WorkerClass(new URL('worker.min.js', assets));
  } catch {
    throw new Error('Browser OCR could not start. Reload the page and try again.');
  }
  try {
    // Use the pinned Tesseract.js 7 worker protocol so the worker can be
    // terminated even while its engine or language models are initializing.
    await workerStep(worker, 'load', { options: { corePath: assets.href, lstmOnly: true } }, signal, onProgress);
    await workerStep(worker, 'loadLanguage', { langs: codes, options: {
      langPath: assets.href, cachePath: imageOcrAssetPath, gzip: true, lstmOnly: true,
    } }, signal, onProgress);
    await workerStep(worker, 'initialize', { langs: codes, oem: 1 }, signal, onProgress);
    return {
      async recognize(image) {
        onProgress?.('Reading image text');
        const bytes = new Uint8Array(await image.arrayBuffer());
        const result = await workerStep(worker, 'recognize', { image: bytes, options: {}, output: { text: true } },
          signal, onProgress, [bytes.buffer]);
        return typeof result?.text === 'string' ? result.text.trim() : '';
      },
      terminate() { worker.terminate(); },
    };
  } catch (error) {
    worker.terminate();
    throw error;
  }
}

export async function recognizeImageText(image, languages, { signal, onProgress, WorkerClass } = {}) {
  const timeout = AbortSignal.timeout(120_000);
  const jobSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let worker;
  try {
    worker = await createImageOcrWorker(languages, { signal: jobSignal, onProgress, WorkerClass });
    const text = await worker.recognize(image);
    if (!text) throw new Error('No readable text was found. Try a clearer image.');
    return text;
  } catch (error) {
    if (timeout.aborted && !signal?.aborted) throw new Error('OCR took too long. Try a smaller or clearer image.');
    throw error;
  } finally {
    worker?.terminate();
  }
}
