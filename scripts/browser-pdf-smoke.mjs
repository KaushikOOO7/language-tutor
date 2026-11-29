import assert from 'node:assert/strict';
import { makePdf } from '../tests/pdf-fixtures.mjs';

export async function verifyBrowserPdf({ evaluate, waitFor }) {
  await evaluate(`(() => {
    const originalFetch = window.fetch;
    window.pdfSmoke = { Worker: window.Worker, requests: [], ocrWorkers: 0 };
    window.fetch = (...args) => {
      if (args[0] === '/api/tools/documents') pdfSmoke.requests.push(JSON.parse(args[1].body));
      return originalFetch(...args);
    };
    window.Worker = class extends pdfSmoke.Worker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes('/tesseract-')) pdfSmoke.ocrWorkers++;
      }
    };
    document.querySelector('[data-route=documents]').click();
  })()`);
  assert.equal(await evaluate("performance.getEntriesByType('resource').some(entry => entry.name.includes('/ocr-assets/pdf-'))"), false);
  const choose = (bytes, filename) => evaluate(`(() => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), character => character.charCodeAt(0));
    transfer.items.add(new File([bytes], ${JSON.stringify(filename)}, { type: 'application/pdf' }));
    const field = document.querySelector('#tool-file');
    field.files = transfer.files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const field = (id, value) => evaluate(`(() => {
    const control = document.getElementById(${JSON.stringify(id)});
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const open = async (bytes, filename, count) => {
    await choose(bytes, filename);
    await waitFor(`document.querySelector('#pdf-last-page')?.max === '${count}' || Boolean(document.querySelector('#pdf-error')?.textContent)`, 150);
    assert.equal(await evaluate("document.querySelector('#pdf-error')?.textContent"), '');
    assert.equal(await evaluate("document.querySelector('#pdf-last-page')?.max"), String(count));
  };
  const start = () => evaluate("document.querySelector('[data-action=extract-pdf]').click()");
  const review = () => evaluate("document.querySelector('#pdf-extracted-text')?.value");
  const finish = () => waitFor("document.querySelector('#pdf-coverage') && !document.querySelector('#pdf-overall-progress')", 350);

  const textOnly = makePdf([{ lines: ['FIRST SEARCHABLE PARAGRAPH', 'SECOND PARAGRAPH'] }, {}, { lines: ['LAST SEARCHABLE PAGE'] }]);
  await open(textOnly, 'searchable.pdf', 3);
  await waitFor("document.querySelector('img.upload-preview')?.naturalWidth > 0");
  assert.equal(await evaluate("document.querySelector('img.upload-preview').alt"), 'Preview of PDF page 1');
  assert.equal(await evaluate("document.querySelector('#pdf-method') === null"), true);
  await start();
  await finish();
  assert.match(await review(), /FIRST SEARCHABLE PARAGRAPH\n\nSECOND PARAGRAPH[\s\S]*LAST SEARCHABLE PAGE/);
  assert.match(await evaluate("document.querySelector('#pdf-coverage').textContent"), /No readable text · pages 2/);
  assert.equal(await evaluate('pdfSmoke.ocrWorkers'), 0, 'searchable and empty pages must skip OCR');

  const makeScan = async (label, width = 1100, height = 700) => {
    const url = await evaluate(`(() => {
      const canvas = document.createElement('canvas');
      canvas.width = ${width};
      canvas.height = ${height};
      const context = canvas.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#191919';
      context.font = 'bold 66px sans-serif';
      context.fillText(${JSON.stringify(label)}, 60, 330);
      const jpeg = canvas.toDataURL('image/jpeg', 0.96);
      canvas.width = canvas.height = 0;
      return jpeg;
    })()`);
    return { width, height, bytes: Buffer.from(url.split(',')[1], 'base64') };
  };
  const scan = await makeScan('SCANNED SECOND PAGE');
  const scans = makePdf([{ jpeg: scan }, { jpeg: await makeScan('ANOTHER SCANNED PAGE') }]);
  await open(scans, 'scans.pdf', 2);
  await field('pdf-ocr-additional-language', 'spa');
  await start();
  await finish();
  assert.match(await review(), /SCANNED SECOND PAGE[\s\S]*ANOTHER SCANNED PAGE/i);
  assert.equal(await evaluate('pdfSmoke.ocrWorkers'), 1, 'both scans should share one OCR worker');

  const mixed = makePdf([{ lines: ['DIGITAL FIRST PAGE'] }, { jpeg: scan, lines: ['2'] }, {}, { lines: ['DIGITAL LAST PAGE'] }]);
  await open(mixed, 'mixed.pdf', 4);
  await field('tool-source', 'Japanese');
  assert.match(await evaluate("document.querySelector('#pdf-ocr-language-note').textContent"), /no model for Japanese/);
  await field('tool-source', 'English');
  await start();
  await finish();
  assert.match(await review(), /DIGITAL FIRST PAGE[\s\S]*SCANNED SECOND PAGE[\s\S]*DIGITAL LAST PAGE/i);
  const coverage = await evaluate("document.querySelector('#pdf-coverage').textContent");
  assert.match(coverage, /PDF text · pages 1, 4/);
  assert.match(coverage, /OCR text · pages 2/);
  assert.match(coverage, /No readable text · pages 3/);
  const edited = 'Reviewed PDF text, edited before translation.';
  await field('pdf-extracted-text', edited);
  await evaluate("document.querySelector('#language-tool-form').requestSubmit()");
  await waitFor("document.querySelector('.tool-output .translated-text')?.textContent.includes('Translated document section.') && !document.querySelector('.busy-banner')");
  const request = await evaluate('pdfSmoke.requests.at(-1)');
  assert.equal(request.filename, 'mixed.pdf');
  assert.equal(request.extractedText, edited);
  assert.equal(Object.hasOwn(request, 'fileBase64'), false);
  assert.equal(await evaluate("Boolean(document.querySelector('[data-action=download-tool-result]'))"), true);
  const history = await evaluate("fetch('/api/translations?q=Reviewed%20PDF%20text').then(r => r.json())");
  assert.equal(history.translations.length, 1);
  assert.equal(history.translations[0].tool, 'documents');
  assert.equal(history.translations[0].result.extractionSource, 'browser-extracted-text');
  assert.equal(history.translations[0].input.text, edited);

  const largeScan = await makeScan('HIGH RESOLUTION SCAN', 5000, 5000);
  await open(makePdf([{ jpeg: largeScan }, { lines: ['TEXT AFTER LARGE SCAN'] }]), 'large-scan.pdf', 2);
  await start();
  await finish();
  assert.equal(await review(), 'TEXT AFTER LARGE SCAN');
  const memoryCoverage = await evaluate("document.querySelector('#pdf-coverage').textContent");
  assert.match(memoryCoverage, /Could not extract · pages 1/);
  assert.match(memoryCoverage, /exceeds the 24-megapixel limit/);

  await choose(makePdf([{ lines: ['PRIVATE TEST DOCUMENT'] }], { encrypted: true }), 'encrypted.pdf');
  await waitFor("document.querySelector('#pdf-error')?.textContent.includes('password-protected')");
  await choose(Buffer.from('%PDF-1.4\ncorrupt PDF data'), 'corrupt.pdf');
  await waitFor("document.querySelector('#pdf-error')?.textContent.includes('corrupt or incomplete')");
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(8000001)], 'large.pdf', { type: 'application/pdf' }));
    document.querySelector('#tool-file').files = transfer.files;
    document.querySelector('#tool-file').dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('#pdf-error')?.textContent.includes('up to 8 MB')");
  const long = makePdf([...Array.from({ length: 20 }, () => ({})), { lines: ['SELECTED LATE PAGE'] }]);
  await open(long, 'long.pdf', 21);
  assert.equal(await evaluate("document.querySelector('#pdf-last-page').value"), '');
  await field('pdf-last-page', '21');
  await start();
  await waitFor("document.querySelector('#pdf-error')?.textContent.includes('at most 20 pages')");
  await field('pdf-first-page', '21');
  await start();
  await finish();
  assert.match(await review(), /SELECTED LATE PAGE/);
  assert.match(await evaluate("document.querySelector('#pdf-coverage').textContent"), /Not included · pages 1–20/);
  assert.match(await evaluate("document.querySelector('#language-tool-form [type=submit]').textContent"), /Translate extracted pages/);

  await open(mixed, 'partial.pdf', 4);
  await evaluate(`window.Worker = class {
    constructor(url, options) {
      if (!String(url).includes('/tesseract-')) return new pdfSmoke.Worker(url, options);
    }
    postMessage() { queueMicrotask(() => this.onerror?.(new Event('error', { cancelable: true }))); }
    terminate() { pdfSmoke.failedTerminated = true; }
  }`);
  await start();
  await finish();
  assert.match(await review(), /DIGITAL FIRST PAGE[\s\S]*DIGITAL LAST PAGE/);
  assert.match(await evaluate("document.querySelector('#pdf-coverage').textContent"), /Could not extract · pages 2/);
  assert.equal(await evaluate('pdfSmoke.failedTerminated'), true);
  await evaluate(`window.Worker = class {
    constructor(url, options) {
      if (!String(url).includes('/tesseract-')) return new pdfSmoke.Worker(url, options);
    }
    postMessage() { pdfSmoke.ocrWaiting = true; }
    terminate() { pdfSmoke.cancelTerminated = true; }
  }`);
  await start();
  await waitFor("pdfSmoke.ocrWaiting && document.querySelector('#pdf-progress-label')?.textContent.includes('Page 2')", 150);
  await evaluate("document.querySelector('[data-action=cancel-pdf]').click()");
  await finish();
  assert.equal(await evaluate('pdfSmoke.cancelTerminated'), true);
  assert.match(await review(), /DIGITAL FIRST PAGE/);
  assert.match(await evaluate("document.querySelector('#pdf-coverage').textContent"), /Not included · pages 2–4/);
  await evaluate('window.Worker = pdfSmoke.Worker');
  console.log('Browser PDF passed: real text, scanned and mixed pages, order and blank pages, encrypted and corrupt files, file size, image and range limits, edited translation, history, and partial OCR failure and cancellation.');
}
