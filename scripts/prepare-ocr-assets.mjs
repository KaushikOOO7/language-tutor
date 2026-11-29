import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import { imageOcrAssetPath, ocrLanguages } from '../public/image-ocr.js';
import { pdfAssetPath } from '../public/pdf-extraction.js';

const dependencies = new URL('../node_modules/', import.meta.url);
const destination = new URL(`../public${imageOcrAssetPath}`, import.meta.url);
const engine = JSON.parse(await readFile(new URL('tesseract.js/package.json', dependencies), 'utf8'));
if (imageOcrAssetPath !== `/ocr-assets/tesseract-${engine.version}/`) {
  throw new Error('Update the OCR asset path and verify the pinned Tesseract worker protocol before changing versions.');
}

const assets = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/dist/worker.min.js.LICENSE.txt', 'worker.min.js.LICENSE.txt'],
  ['tesseract.js/LICENSE.md', 'tesseract-license.txt'],
  ['tesseract.js-core/LICENSE', 'tesseract-core-license.txt'],
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map(variant => {
    const name = `tesseract-core-${variant}.wasm.js`;
    return [`tesseract.js-core/${name}`, name];
  }),
  ...Object.values(ocrLanguages).map(code => [
    `@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`, `${code}.traineddata.gz`,
  ]),
];

await mkdir(destination, { recursive: true });
await Promise.all(assets.map(([source, filename]) => copyFile(new URL(source, dependencies), new URL(filename, destination))));

const pdfPackage = new URL('pdfjs-dist/', dependencies);
const pdfDestination = new URL(`../public${pdfAssetPath}`, import.meta.url);
const pdf = JSON.parse(await readFile(new URL('package.json', pdfPackage), 'utf8'));
if (pdfAssetPath !== `/ocr-assets/pdf-${pdf.version}/`) {
  throw new Error('Update the versioned PDF.js asset path before changing the PDF.js release.');
}
await mkdir(pdfDestination, { recursive: true });
await Promise.all([
  ...['pdf.min.mjs', 'pdf.worker.min.mjs'].map(name =>
    copyFile(new URL(`build/${name}`, pdfPackage), new URL(name, pdfDestination))),
  copyFile(new URL('LICENSE', pdfPackage), new URL('pdfjs-license.txt', pdfDestination)),
  ...['cmaps', 'standard_fonts', 'iccs', 'wasm'].map(directory =>
    cp(new URL(directory, pdfPackage), new URL(directory, pdfDestination), { recursive: true })),
]);
