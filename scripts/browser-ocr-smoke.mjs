import assert from 'node:assert/strict';

export async function verifyBrowserOcr({ evaluate, waitFor, configureAzure }) {
  const fixtures = `(() => {
    window.ocrSmoke = {
      draw(text, blur) {
        const canvas = document.createElement('canvas');
        canvas.width = 1100;
        canvas.height = 280;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (blur) ctx.filter = 'blur(85px)';
        ctx.fillStyle = '#141414';
        ctx.font = 'bold 70px sans-serif';
        ctx.fillText(text, 55, 160);
        return canvas;
      },
      selectFile(file) {
        const transfer = new DataTransfer();
        transfer.items.add(file);
        const field = document.querySelector('#tool-file');
        field.files = transfer.files;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      },
      async upload(text, type, blur) {
        const canvas = this.draw(text, blur);
        const image = await new Promise(resolve => canvas.toBlob(resolve, type, 0.95));
        this.selectFile(new File([image], type === 'image/jpeg' ? 'sample.jpg' : 'sample.png', { type }));
      },
      requests: [],
      NativeWorker: window.Worker,
    };
    const originalFetch = window.fetch;
    window.fetch = (...args) => {
      if (['/api/tools/image-translate', '/api/tools/camera-translate'].includes(args[0])) {
        ocrSmoke.requests.push({ path: args[0], ...JSON.parse(args[1].body) });
      }
      return originalFetch(...args);
    };
  })()`;
  await evaluate(fixtures);

  const click = action => evaluate(`document.querySelector('[data-action=${action}]').click()`);
  const field = (id, value) => evaluate(`(() => {
    const element = document.getElementById(${JSON.stringify(id)});
    element.value = ${JSON.stringify(value)};
    element.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const upload = async (text, type, blur = false) => {
    await evaluate(`ocrSmoke.upload(${JSON.stringify(text)}, ${JSON.stringify(type)}, ${blur})`);
    await waitFor("document.querySelector('.upload-preview')?.naturalWidth > 0 && !document.querySelector('#tool-file').disabled");
  };
  const extract = async expected => {
    await click('extract-image-text');
    await waitFor("document.querySelector('#image-extracted-text') || document.querySelector('#ocr-error')?.textContent", 300);
    const error = await evaluate("document.querySelector('#ocr-error')?.textContent");
    assert.equal(error, '');
    assert.match(await evaluate("document.querySelector('#image-extracted-text').value"), expected);
  };
  const translate = async (tool, reviewedText) => {
    await evaluate(`(() => {
      const editor = document.querySelector('#image-extracted-text');
      editor.value = ${JSON.stringify(reviewedText)};
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#language-tool-form').requestSubmit();
    })()`);
    await waitFor("document.querySelector('.translated-text')?.textContent.includes('Hello') && !document.querySelector('.busy-banner')");
    const request = await evaluate('ocrSmoke.requests.at(-1)');
    assert.equal(request.path, '/api/tools/' + tool);
    assert.equal(request.extractedText, reviewedText);
    assert.equal(Object.hasOwn(request, 'fileBase64'), false);
    const saved = await evaluate(`fetch('/api/translations').then(r => r.json()).then(data =>
      data.translations.find(row => row.tool === ${JSON.stringify(tool)}))`);
    assert.equal(saved.input.text, reviewedText);
    assert.equal(saved.result.extractionSource, 'browser-extracted-text');
  };

  await evaluate("document.querySelector('[data-route=translate]').click(); document.querySelector('[data-tool=image-translate]').click()");
  assert.equal(await evaluate("document.querySelector('#ocr-method') === null"), true, 'Azure fallback must be hidden when unavailable');
  await field('tool-source', 'Japanese');
  await waitFor("document.querySelector('#ocr-language-note')?.textContent.includes('no model for Japanese')");
  await field('tool-source', 'English');
  assert.equal(await evaluate("document.querySelector('#ocr-language').value"), 'eng');
  await upload('HELLO FRIEND', 'image/png');
  assert.equal(await evaluate("performance.getEntriesByType('resource').some(entry => entry.name.includes('/ocr-assets/'))"), false);
  await extract(/HELLO FRIEND/i);

  await field('ocr-additional-language', 'spa');
  await upload('HOLA MUNDO', 'image/jpeg');
  await extract(/HOLA MUNDO/i);
  await translate('image-translate', 'Hola mundo, reviewed.');

  await field('ocr-additional-language', '');
  for (const [text, blur] of [['', false], ['UNREADABLE', true]]) {
    await upload(text, 'image/png', blur);
    await click('extract-image-text');
    await waitFor("document.querySelector('#ocr-error')?.textContent.includes('Try a clearer image')", 300);
    assert.equal(await evaluate("Boolean(document.querySelector('#image-extracted-text'))"), false);
  }
  await evaluate("ocrSmoke.selectFile(new File(['GIF89a'], 'unsupported.gif', { type: 'image/gif' }))");
  await waitFor("document.querySelector('#ocr-error')?.textContent.includes('Choose a PNG or JPEG')");
  await evaluate("ocrSmoke.selectFile(new File([new Uint8Array(8000001)], 'large.png', { type: 'image/png' }))");
  await waitFor("document.querySelector('#ocr-error')?.textContent.includes('up to 8 MB')");

  await upload('RETRY THIS IMAGE', 'image/png');
  await evaluate(`window.Worker = class FailingWorker {
    postMessage() { queueMicrotask(() => this.onerror?.(new Event('error', { cancelable: true }))); }
    terminate() { ocrSmoke.failedWorkerTerminated = true; }
  }`);
  await click('extract-image-text');
  await waitFor("document.querySelector('#ocr-error')?.textContent.includes('Browser OCR could not load')");
  assert.equal(await evaluate('ocrSmoke.failedWorkerTerminated'), true);
  await evaluate(`window.Worker = class PendingWorker {
    postMessage() { ocrSmoke.pendingWorkerStarted = true; }
    terminate() { ocrSmoke.pendingWorkerTerminated = true; }
  }`);
  await click('extract-image-text');
  await waitFor("ocrSmoke.pendingWorkerStarted && document.querySelector('#ocr-progress')");
  await click('cancel-image-ocr');
  await waitFor("ocrSmoke.pendingWorkerTerminated && document.querySelector('.ocr-controls').textContent.includes('Text extraction cancelled')");
  assert.equal(await evaluate("Boolean(document.querySelector('#image-extracted-text'))"), false);
  await evaluate('window.Worker = ocrSmoke.NativeWorker');

  await evaluate("document.querySelector('[data-tool=camera-translate]').click()");
  await evaluate(`Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    configurable: true, value: async () => { throw new DOMException('Permission denied', 'NotAllowedError'); },
  })`);
  await click('open-camera');
  await waitFor("document.querySelector('#ocr-error')?.textContent.includes('Camera access was denied')");
  await evaluate(`Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    configurable: true, value: async () => {
      const canvas = ocrSmoke.draw('CAMERA SAMPLE', false);
      ocrSmoke.camera = canvas.captureStream(0);
      const [track] = ocrSmoke.camera.getVideoTracks();
      const ctx = canvas.getContext('2d');
      let frame = 0;
      const frames = setInterval(() => {
        if (track.readyState === 'ended') clearInterval(frames);
        else {
          ctx.fillStyle = frame++ % 2 ? '#fff' : '#111';
          ctx.fillRect(0, 0, 1, 1);
          track.requestFrame();
        }
      }, 100);
      return ocrSmoke.camera;
    },
  })`);
  await click('open-camera');
  await waitFor(`(() => {
    const video = document.querySelector('#camera-feed');
    return video?.videoWidth > 0 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime > 0;
  })()`);
  await click('capture-camera');
  await waitFor("document.querySelector('.upload-zone strong')?.textContent.includes('camera-capture.png')");
  assert.equal(await evaluate("ocrSmoke.camera.getTracks().every(track => track.readyState === 'ended')"), true);
  await extract(/CAMERA SAMPLE/i);
  await translate('camera-translate', 'Camera sample, reviewed.');
  await evaluate("delete navigator.mediaDevices.getUserMedia");

  await evaluate("document.querySelector('.topbar [data-action=settings]').click(); document.querySelector('[data-action=logout]').click()");
  await waitFor("Boolean(document.querySelector('.preview-notice'))");
  await evaluate(`document.querySelector('.topbar [data-action=auth]').click();
    document.querySelector('#name').value = 'Another Learner';
    document.querySelector('#email').value = 'another-browser@example.com';
    document.querySelector('#password').value = 'another-browser-test-password';
    document.querySelector('#auth-form').requestSubmit()`);
  await waitFor("!document.querySelector('.preview-notice') && !document.querySelector('#modal').open");
  assert.deepEqual(await evaluate("fetch('/api/translations').then(r => r.json()).then(data => data.translations)"), []);

  await configureAzure();
  await waitFor("!window.ocrSmoke && document.querySelector('.hero') && !document.querySelector('.preview-notice')");
  await evaluate(fixtures);
  await evaluate("document.querySelector('[data-route=translate]').click(); document.querySelector('[data-tool=image-translate]').click()");
  assert.equal(await evaluate("document.querySelector('#ocr-method').value"), 'browser');
  await field('ocr-method', 'azure');
  await upload('AZURE FIXTURE', 'image/png');
  await evaluate("document.querySelector('#language-tool-form').requestSubmit()");
  await waitFor("document.querySelector('.translated-text')?.textContent.includes('Hello') && !document.querySelector('.busy-banner')");
  const rawRequest = await evaluate('ocrSmoke.requests.at(-1)');
  assert.equal(rawRequest.path, '/api/tools/image-translate');
  assert.ok(rawRequest.fileBase64);
  assert.equal(Object.hasOwn(rawRequest, 'extractedText'), false);
  console.log('Browser OCR passed: PNG, JPEG, two languages, blank and blurry images, validation, worker failure and cancellation, camera permission and capture, edited translation payloads, private history, and explicit Azure fallback.');
}
