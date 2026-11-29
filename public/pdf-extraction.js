import { createImageOcrWorker, maxExtractedTextLength, maxImageBytes } from './image-ocr.js';

export const pdfAssetPath = '/ocr-assets/pdf-6.5.438/';
export const pdfLimits = Object.freeze({
  bytes: maxImageBytes,
  pages: 20,
  dimension: 2200,
  pixels: 3_500_000,
  embeddedImagePixels: 24_000_000,
  text: maxExtractedTextLength,
  timeoutMs: 120_000,
});

const assets = new URL(pdfAssetPath, import.meta.url);
const pdfTypes = ['', 'application/pdf', 'application/x-pdf', 'application/octet-stream'];
const loadLibrary = () => import(new URL('pdf.min.mjs', assets).href);
const makeCanvas = () => document.createElement('canvas');
class PdfImageLimit extends Error {}

export async function validatePdfFile(file) {
  if (file.size > pdfLimits.bytes) throw new Error('Choose a PDF up to 8 MB.');
  if (!/\.pdf$/i.test(file.name) || !pdfTypes.includes(file.type)) throw new Error('Choose a PDF file with a valid PDF file type.');
  if (await file.slice(0, 5).text() !== '%PDF-') throw new Error('The file does not have a valid PDF signature.');
}

export function validatePdfRange(start, end, totalPages) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > totalPages) {
    throw new Error(`Choose a valid page range from 1 to ${totalPages}.`);
  }
  if (end - start + 1 > pdfLimits.pages) throw new Error(`Choose at most ${pdfLimits.pages} pages per extraction.`);
}

async function abortable(promise, signal) {
  const aborted = Promise.withResolvers();
  const cancel = () => aborted.reject(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  try { return await Promise.race([promise, aborted.promise]); }
  finally { signal.removeEventListener('abort', cancel); }
}

function stopMessage(reason) {
  if (reason?.name === 'TimeoutError') return 'PDF processing reached its time limit. Try a smaller page range.';
  if (reason?.name === 'AbortError') return 'PDF processing was cancelled.';
  return reason?.message || 'PDF processing stopped. Try the page range again.';
}

async function withPdf(file, { signal, timeoutMs, loadPdfJs = loadLibrary, WorkerClass = globalThis.Worker }, process) {
  const workerFailure = new AbortController();
  const signals = [AbortSignal.timeout(timeoutMs), workerFailure.signal];
  if (signal) signals.push(signal);
  const jobSignal = AbortSignal.any(signals);
  let worker, pdfWorker, task;
  try {
    await validatePdfFile(file);
    jobSignal.throwIfAborted();
    let library;
    try { library = await abortable(loadPdfJs(), jobSignal); }
    catch { throw new Error('PDF.js could not load. Reload the page and try again.'); }
    const data = new Uint8Array(await abortable(file.arrayBuffer(), jobSignal));
    const workerError = new Error('The PDF worker could not load or stopped unexpectedly. Try again.');
    try { worker = new WorkerClass(new URL('pdf.worker.min.mjs', assets), { type: 'module' }); }
    catch { throw workerError; }
    const fail = event => {
      event.preventDefault();
      workerFailure.abort(workerError);
    };
    worker.addEventListener('error', fail, { once: true });
    worker.addEventListener('messageerror', fail, { once: true });
    let imageLimitReached = false;
    worker.addEventListener('message', ({ data }) => {
      // PDF.js 6.5.438 can resolve an unfinished operator list after a worker stream error.
      if (data?.reason?.message === 'Image exceeded maximum allowed size and was removed.') imageLimitReached = true;
    });
    const withinImageLimit = async read => {
      imageLimitReached = false;
      try { return await read(); }
      finally {
        if (imageLimitReached && !jobSignal.aborted) {
          throw new PdfImageLimit(`An embedded image exceeds the ${pdfLimits.embeddedImagePixels / 1_000_000}-megapixel limit. Try a lower-resolution copy.`);
        }
      }
    };
    pdfWorker = library.PDFWorker.create({ port: worker });
    task = library.getDocument({
      data,
      worker: pdfWorker,
      cMapUrl: new URL('cmaps/', assets).href,
      standardFontDataUrl: new URL('standard_fonts/', assets).href,
      iccUrl: new URL('iccs/', assets).href,
      wasmUrl: new URL('wasm/', assets).href,
      canvasMaxAreaInBytes: pdfLimits.pixels * 4,
      maxImageSize: pdfLimits.embeddedImagePixels,
      disableFontFace: true,
      disableWorkerRendering: true,
      stopAtErrors: true,
    });
    let pdf;
    try { pdf = await abortable(task.promise, jobSignal); }
    catch (error) {
      if (error.name === 'PasswordException') throw new Error('This PDF is password-protected. Upload an unlocked copy.');
      throw new Error('The PDF could not be opened. It may be corrupt or incomplete.');
    }
    return await process(pdf, library, jobSignal, withinImageLimit);
  } catch (error) {
    if (jobSignal.aborted) {
      if (signal?.aborted) throw signal.reason;
      throw new Error(stopMessage(jobSignal.reason));
    }
    throw error;
  } finally {
    if (task) {
      try { await abortable(task.destroy(), jobSignal); }
      catch { /* A failed or cancelled worker may not answer the teardown request. */ }
    }
    try { pdfWorker?.destroy(); }
    finally { worker?.terminate(); }
  }
}

async function renderPage(page, library, signal, canvasFactory, dimension = pdfLimits.dimension) {
  const { width, height } = page.getViewport({ scale: 1 });
  if (!Number.isFinite(width * height) || width <= 0 || height <= 0) throw new Error('Invalid PDF page dimensions.');
  const scale = Math.min(2.5, dimension / Math.max(width, height), Math.sqrt(pdfLimits.pixels / (width * height)));
  const viewport = page.getViewport({ scale });
  const canvas = canvasFactory();
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  let render;
  try {
    signal.throwIfAborted();
    render = page.render({ canvas, viewport, annotationMode: library.AnnotationMode.DISABLE, background: '#fff' });
    await abortable(render.promise, signal);
    const image = await abortable(new Promise(resolve => canvas.toBlob(resolve, 'image/png')), signal);
    if (!image) throw new Error('The PDF page could not be converted into an image.');
    return image;
  } finally {
    if (signal.aborted) render?.cancel();
    canvas.width = canvas.height = 0;
  }
}

export function inspectPdf(file, { signal, canvasFactory = makeCanvas, ...dependencies } = {}) {
  return withPdf(file, { ...dependencies, signal, timeoutMs: 40_000 }, async (pdf, library, jobSignal, withinImageLimit) => {
    let page;
    try {
      page = await abortable(pdf.getPage(1), jobSignal);
      const preview = await withinImageLimit(() => renderPage(page, library, jobSignal, canvasFactory, 400));
      return { pageCount: pdf.numPages, preview };
    } catch (error) {
      if (jobSignal.aborted) throw error;
      return { pageCount: pdf.numPages, previewUnavailable: true };
    } finally { page?.cleanup(); }
  });
}

class PdfTextLimit extends Error {}

async function readTextLayer(page, signal) {
  const reader = page.streamTextContent().getReader();
  const parts = [];
  let previous, length = 0, finished = false;
  try {
    while (!finished) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) { finished = true; break; }
      for (const item of value.items) {
        if (typeof item.str !== 'string') continue;
        const height = Math.max(previous?.height || item.height || 0, 4);
        const verticalGap = Math.abs((item.transform?.[5] || 0) - (previous?.transform?.[5] || 0));
        let separator = '';
        if (previous) {
          if (verticalGap > height * 1.7) separator = '\n\n';
          else if (previous.hasEOL || verticalGap > height * 0.65) separator = '\n';
          else {
            const gap = (item.transform?.[4] || 0) - (previous.transform?.[4] || 0);
            const spacing = previous.dir === 'rtl' ? -(gap + item.width) : gap - previous.width;
            if (spacing > height * 0.15 && /\S$/u.test(previous.str) && /^\S/u.test(item.str)) separator = ' ';
          }
        }
        const text = item.str.replaceAll('\0', '');
        length += separator.length + text.length;
        if (length > pdfLimits.text) throw new PdfTextLimit();
        parts.push(separator, text);
        if (text || item.hasEOL) previous = item;
      }
    }
    return parts.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  } finally {
    if (!finished) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function extractPage(page, library, signal, canvasFactory, recognize, progress, withinImageLimit) {
  const text = await readTextLayer(page, signal);
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length || 0;
  const replacements = text.match(/\uFFFD/gu)?.length || 0;
  const usable = Boolean(text) && (!replacements || letters >= replacements * 4);
  if (usable && letters >= 32) return { text, status: 'text' };

  const { fnArray } = await withinImageLimit(() => abortable(page.getOperatorList({ annotationMode: library.AnnotationMode.DISABLE }), signal));
  const raster = [
    library.OPS.paintImageXObject, library.OPS.paintInlineImageXObject, library.OPS.paintImageMaskXObject,
    library.OPS.paintImageXObjectRepeat, library.OPS.paintInlineImageXObjectGroup,
    library.OPS.paintImageMaskXObjectRepeat, library.OPS.paintImageMaskXObjectGroup,
  ];
  if (usable && !fnArray.some(operator => raster.includes(operator))) return { text, status: 'text' };
  if (!fnArray.length) return { text: '', status: 'empty' };
  progress('Rendering scanned page');
  const image = await withinImageLimit(() => renderPage(page, library, signal, canvasFactory));
  const recognized = await recognize(image);
  if (recognized) return { text: recognized, status: 'ocr' };
  return usable
    ? { text, status: 'text', detail: 'Only the existing text layer was readable.' }
    : { text: '', status: 'empty' };
}

export function extractPdf(file, { start, end, languages, signal, onProgress, canvasFactory = makeCanvas,
  startOcr = createImageOcrWorker, ...dependencies }) {
  return withPdf(file, { ...dependencies, signal, timeoutMs: pdfLimits.timeoutMs }, async (pdf, library, jobSignal, withinImageLimit) => {
    validatePdfRange(start, end, pdf.numPages);
    const total = end - start + 1;
    const pages = [];
    const sections = [];
    let length = 0;
    let scanner, ocrStartError, stopped;
    try {
      for (let number = start; number <= end; number++) {
        const progress = (label, value) => onProgress?.({ label, value, page: number, completed: pages.length, total });
        let page;
        try {
          jobSignal.throwIfAborted();
          progress('Checking the text layer');
          page = await abortable(pdf.getPage(number), jobSignal);
          const recognize = async image => {
            if (ocrStartError) throw ocrStartError;
            if (!scanner) {
              try { scanner = await startOcr(languages, { signal: jobSignal, onProgress: progress }); }
              catch (error) { ocrStartError = error; throw error; }
            }
            progress('Reading scanned page');
            return scanner.recognize(image);
          };
          const { text, status, detail } = await extractPage(page, library, jobSignal, canvasFactory, recognize, progress, withinImageLimit);
          const nextLength = length + (text ? text.length + (sections.length ? 2 : 0) : 0);
          if (nextLength > pdfLimits.text) throw new PdfTextLimit();
          if (text) sections.push(text);
          length = nextLength;
          pages.push({ number, status, detail });
        } catch (error) {
          if (jobSignal.aborted) { stopped = stopMessage(jobSignal.reason); break; }
          if (error instanceof PdfTextLimit) {
            stopped = 'The 24,000-character limit was reached before including this page. Choose a smaller range or split the PDF.';
            break;
          }
          const detail = error === ocrStartError || error instanceof PdfImageLimit ? error.message : 'The page could not be read or rendered.';
          pages.push({ number, status: 'failed', detail });
        } finally { page?.cleanup(); }
        progress('Page processed', 1);
      }
    } finally { scanner?.terminate(); }
    return { totalPages: pdf.numPages, start, end, pages, text: sections.join('\n\n'), stopped };
  });
}
