import assert from 'node:assert/strict';
import test from 'node:test';
import { extractPdf, inspectPdf, pdfAssetPath, pdfLimits, validatePdfFile } from '../public/pdf-extraction.js';
import { makePdf } from './pdf-fixtures.mjs';

const pdfFile = new File([makePdf([{ lines: ['Test PDF'] }])], 'test.pdf', { type: 'application/pdf' });
const textItem = (str, y = 200) => ({ str, width: str.length * 6, height: 12, transform: [12, 0, 0, 12, 10, y], hasEOL: true });

function fixture(specifications, overrides = {}) {
  const calls = { pages: [], renders: [], cleaned: [], canvases: [], workers: [], terminated: 0, destroyed: 0, ocr: 0 };
  const library = {
    AnnotationMode: { DISABLE: 0 },
    OPS: { paintImageXObject: 10 },
    PDFWorker: { create() { return { destroy() {} }; } },
    getDocument(options) {
      calls.options = options;
      return {
        promise: overrides.document || Promise.resolve({
          numPages: specifications.length,
          async getPage(number) {
            calls.pages.push(number);
            const { items = [], scanned, fails, operators, width = 612, height = 780 } = specifications[number - 1];
            if (fails) throw new Error('Unreadable fixture page');
            return {
              streamTextContent: () => new ReadableStream({ start(controller) { controller.enqueue({ items }); controller.close(); } }),
              getOperatorList: async () => ({ fnArray: operators || (scanned ? [10] : items.length ? [1] : []) }),
              getViewport: ({ scale }) => ({ width: width * scale, height: height * scale }),
              render({ canvas }) {
                calls.renders.push([number, canvas.width, canvas.height]);
                canvas.value = String(number);
                return { promise: Promise.resolve(), cancel() {} };
              },
              cleanup() { calls.cleaned.push(number); },
            };
          },
        }),
        async destroy() { calls.destroyed++; },
      };
    },
  };
  class WorkerClass extends EventTarget {
    constructor(url, options) {
      super();
      calls.workers.push([url.pathname, options]);
      if (overrides.workerError) queueMicrotask(() => this.dispatchEvent(new Event('error', { cancelable: true })));
    }
    terminate() { calls.terminated++; }
  }
  const canvasFactory = () => {
    const canvas = { value: '', toBlob(callback) { callback(new Blob([this.value], { type: 'image/png' })); } };
    calls.canvases.push(canvas);
    return canvas;
  };
  const dependencies = {
    loadPdfJs: async () => library, WorkerClass, canvasFactory,
    async startOcr(languages, { signal }) {
      calls.languages = languages;
      return {
        async recognize(image) {
          calls.ocr++;
          const page = Number(await image.text());
          return overrides.recognize ? overrides.recognize(page, signal) : specifications[page - 1].recognized || '';
        },
        terminate() { calls.ocrTerminated = true; },
      };
    },
  };
  return { calls, dependencies };
}

test('PDF selection validates size, type, and the actual PDF signature', async () => {
  await validatePdfFile(pdfFile);
  await assert.rejects(validatePdfFile(new File(['%PDF-1.4'], 'fake.pdf', { type: 'image/png' })), /valid PDF file type/);
  await assert.rejects(validatePdfFile(new File(['not a PDF'], 'fake.pdf')), /PDF signature/);
  await assert.rejects(validatePdfFile(new File([new Uint8Array(pdfLimits.bytes + 1)], 'large.pdf')), /up to 8 MB/);
});

test('PDF metadata uses the matching module worker and releases the first-page preview resources', async () => {
  const { calls, dependencies } = fixture([{ width: 4000, height: 8000 }, {}]);
  const metadata = await inspectPdf(pdfFile, dependencies);
  assert.equal(metadata.pageCount, 2);
  assert.equal(metadata.preview.type, 'image/png');
  assert.deepEqual(calls.workers, [[pdfAssetPath + 'pdf.worker.min.mjs', { type: 'module' }]]);
  assert.deepEqual(calls.renders, [[1, 200, 400]]);
  assert.equal(calls.canvases[0].width, 0);
  assert.equal(calls.options.stopAtErrors, true);
  assert.equal(calls.options.maxImageSize, pdfLimits.embeddedImagePixels);
  assert.deepEqual(calls.cleaned, [1]);
  assert.equal(calls.destroyed, 1);
  assert.equal(calls.terminated, 1);
});

test('PDF text retains paragraph breaks, page order, and empty-page status without OCR', async () => {
  const { calls, dependencies } = fixture([
    { items: [textItem('First paragraph'), textItem('Second paragraph', 160)] },
    {},
    { items: [textItem('Final page')] },
  ]);
  const result = await extractPdf(pdfFile, { start: 1, end: 3, languages: ['eng'], ...dependencies });
  assert.equal(result.text, 'First paragraph\n\nSecond paragraph\n\nFinal page');
  assert.deepEqual(result.pages.map(page => page.status), ['text', 'empty', 'text']);
  assert.deepEqual(calls.pages, [1, 2, 3]);
  assert.deepEqual(calls.renders, []);
  assert.equal(calls.ocr, 0);
});

test('mixed PDFs OCR image pages in order and keep canvases within the rendering limits', async () => {
  const { calls, dependencies } = fixture([
    { items: [textItem('Searchable first page')] },
    { scanned: true, items: [textItem('2')], recognized: 'Second scanned page', width: 5000, height: 5000 },
    { scanned: true, recognized: 'Third scanned page' },
    { fails: true },
    { items: [textItem('Final searchable page')] },
  ]);
  const result = await extractPdf(pdfFile, { start: 1, end: 5, languages: ['eng', 'spa'], ...dependencies });
  assert.equal(result.text, 'Searchable first page\n\nSecond scanned page\n\nThird scanned page\n\nFinal searchable page');
  assert.deepEqual(result.pages.map(page => page.status), ['text', 'ocr', 'ocr', 'failed', 'text']);
  assert.deepEqual(calls.renders.map(([number]) => number), [2, 3]);
  for (const [, width, height] of calls.renders) {
    assert.ok(Math.max(width, height) <= pdfLimits.dimension);
    assert.ok(width * height <= pdfLimits.pixels);
  }
  assert.ok(calls.canvases.every(canvas => canvas.width === 0 && canvas.height === 0));
  assert.deepEqual(calls.languages, ['eng', 'spa']);
  assert.equal(calls.ocr, 2);
  assert.equal(calls.ocrTerminated, true);
});

test('page and character limits require a smaller range and never return a clipped page', async () => {
  const { calls, dependencies } = fixture(Array.from({ length: pdfLimits.pages + 1 }, () => ({ items: [textItem('a'.repeat(13_000))] })));
  await assert.rejects(extractPdf(pdfFile, { start: 1, end: pdfLimits.pages + 1, languages: ['eng'], ...dependencies }), /at most 20 pages/);
  assert.deepEqual(calls.pages, []);
  const result = await extractPdf(pdfFile, { start: 1, end: 3, languages: ['eng'], ...dependencies });
  assert.deepEqual(result.pages.map(page => page.number), [1]);
  assert.equal(result.text, 'a'.repeat(13_000));
  assert.match(result.stopped, /24,000-character limit/);
  assert.deepEqual(calls.pages, [1, 2]);
});

test('cancelling scanned-page OCR keeps completed pages and destroys both workers', async () => {
  const controller = new AbortController();
  const { calls, dependencies } = fixture([{ items: [textItem('Completed text')] }, { scanned: true }, {}], {
    recognize(number, signal) { controller.abort(); signal.throwIfAborted(); },
  });
  const result = await extractPdf(pdfFile, { start: 1, end: 3, languages: ['eng'], signal: controller.signal, ...dependencies });
  assert.deepEqual(result.pages.map(page => page.number), [1]);
  assert.equal(result.text, 'Completed text');
  assert.match(result.stopped, /cancelled/);
  assert.equal(calls.ocrTerminated, true);
  assert.equal(calls.terminated, 1);
});

test('worker errors and password protection return readable errors and terminate PDF workers', async () => {
  const crashed = fixture([{}], { document: new Promise(() => {}), workerError: true });
  await assert.rejects(inspectPdf(pdfFile, crashed.dependencies), /PDF worker could not load/);
  assert.equal(crashed.calls.terminated, 1);
  for (const [name, message] of [['PasswordException', /password-protected/], ['InvalidPDFException', /corrupt or incomplete/]]) {
    const problem = fixture([{}], { document: {
      then(resolve, reject) { reject(Object.assign(new Error('Fixture error'), { name })); },
    } });
    await assert.rejects(inspectPdf(pdfFile, problem.dependencies), message);
    assert.equal(problem.calls.terminated, 1);
  }
});
