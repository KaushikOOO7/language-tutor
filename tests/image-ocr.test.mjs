import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultOcrLanguage, imageOcrAssetPath, maxImageBytes, recognizeImageText, validateOcrImage } from '../public/image-ocr.js';

const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'sample.png');
const jpeg = new File([new Uint8Array([255, 216, 255, 224])], 'sample.jpeg');

function workerFixture(handle) {
  const workers = [];
  class WorkerClass {
    constructor(url) {
      this.url = url;
      this.calls = [];
      this.terminations = 0;
      workers.push(this);
    }
    postMessage(message, transfer) {
      this.calls.push({ message, transfer });
      queueMicrotask(() => {
        const send = (status, data) => this.onmessage?.({ data: { jobId: message.jobId, status, data } });
        if (handle?.(message, send, this)) return;
        if (message.action === 'recognize') send('progress', { status: 'recognizing text', progress: 0.6 });
        send('resolve', message.action === 'recognize' ? { text: ' Texto leído.\n' } : {});
      });
    }
    terminate() { this.terminations++; }
  }
  return { workers, WorkerClass };
}

test('browser upload validation accepts PNG and JPEG signatures within the size limit', async () => {
  await validateOcrImage(png);
  await validateOcrImage(jpeg);
  await assert.rejects(validateOcrImage(new File(['GIF89a'], 'sample.gif')), /Choose a PNG or JPEG/);
  await assert.rejects(validateOcrImage(new File(['not an image'], 'sample.png')), /does not match/);
  await assert.rejects(validateOcrImage(new File([], 'empty.jpg')), /does not match/);
  await assert.rejects(validateOcrImage(new File([new Uint8Array(maxImageBytes + 1)], 'large.png')), /up to 8 MB/);
});

test('OCR language defaults follow the catalog and unsupported packs never start a worker', async () => {
  assert.equal(defaultOcrLanguage('Kannada', 'English'), 'kan');
  assert.equal(defaultOcrLanguage('Auto', 'Hindi'), 'hin');
  assert.equal(defaultOcrLanguage('Japanese', 'Italian'), 'eng');
  const { workers, WorkerClass } = workerFixture();
  await assert.rejects(recognizeImageText(png, ['jpn'], { WorkerClass }), /supported OCR language/);
  assert.equal(workers.length, 0);
});

test('one worker loads both selected language packs and returns only recognized text', async () => {
  const { workers, WorkerClass } = workerFixture();
  const progress = [];
  const text = await recognizeImageText(jpeg, ['spa', 'eng', 'spa'], { WorkerClass, onProgress: (...event) => progress.push(event) });
  assert.equal(text, 'Texto leído.');
  assert.equal(workers.length, 1);
  const [worker] = workers;
  assert.equal(worker.url.pathname, imageOcrAssetPath + 'worker.min.js');
  assert.deepEqual(worker.calls.map(call => call.message.action), ['load', 'loadLanguage', 'initialize', 'recognize']);
  assert.deepEqual(worker.calls[1].message.payload.langs, ['spa', 'eng']);
  const recognized = worker.calls.at(-1);
  assert.deepEqual(recognized.message.payload.image, new Uint8Array(await jpeg.arrayBuffer()));
  assert.equal(recognized.transfer[0], recognized.message.payload.image.buffer);
  assert.deepEqual(progress.at(-1), ['Reading image text', 0.6]);
  assert.equal(worker.terminations, 1);
});

test('a worker startup failure is reported and the worker is terminated', async () => {
  const { workers, WorkerClass } = workerFixture((message, send, worker) => {
    if (message.action !== 'load') return false;
    worker.onerror(new Event('error', { cancelable: true }));
    return true;
  });
  await assert.rejects(recognizeImageText(png, ['eng'], { WorkerClass }), /Browser OCR could not load/);
  assert.equal(workers[0].terminations, 1);
});

test('cancellation during model loading terminates the worker before recognition', async () => {
  const loading = Promise.withResolvers();
  const { workers, WorkerClass } = workerFixture(message => {
    if (message.action !== 'loadLanguage') return false;
    loading.resolve();
    return true;
  });
  const controller = new AbortController();
  const job = recognizeImageText(png, ['eng'], { WorkerClass, signal: controller.signal });
  const rejected = assert.rejects(job, { name: 'AbortError' });
  await loading.promise;
  controller.abort();
  await rejected;
  assert.deepEqual(workers[0].calls.map(call => call.message.action), ['load', 'loadLanguage']);
  assert.equal(workers[0].terminations, 1);
});

test('empty OCR output asks for a clearer image and releases the worker', async () => {
  const { workers, WorkerClass } = workerFixture((message, send) => {
    if (message.action !== 'recognize') return false;
    send('resolve', { text: '\n' });
    return true;
  });
  await assert.rejects(recognizeImageText(png, ['eng'], { WorkerClass }), /No readable text was found. Try a clearer image/);
  assert.equal(workers[0].terminations, 1);
});
