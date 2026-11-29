import { createHash } from 'node:crypto';

const padding = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest();
const paddedPassword = text => Buffer.concat([Buffer.from(text), padding]).subarray(0, 32);

// PDF Standard Security revision 2 is only used to make a small password-protected test fixture.
function rc4(key, input) {
  const state = Uint8Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) % 256;
    [state[i], state[j]] = [state[j], state[i]];
  }
  let i = 0;
  j = 0;
  return Buffer.from(input.map(byte => {
    i = (i + 1) % 256;
    j = (j + state[i]) % 256;
    [state[i], state[j]] = [state[j], state[i]];
    return byte ^ state[(state[i] + state[j]) % 256];
  }));
}

const literal = text => text.replace(/[\\()]/g, '\\$&');

export function makePdf(pages, { encrypted = false } = {}) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const add = body => objects.push(body);
  let encryption = '', fileKey;
  if (encrypted) {
    const id = md5(Buffer.from('language-tutor-pdf-test'));
    const userPassword = paddedPassword('locked-fixture');
    const owner = rc4(md5(paddedPassword('fixture-owner')).subarray(0, 5), userPassword);
    const permissions = Buffer.from([252, 255, 255, 255]);
    fileKey = md5(userPassword, owner, permissions, id).subarray(0, 5);
    const user = rc4(fileKey, padding);
    const encryptionId = add(`<< /Filter /Standard /V 1 /R 2 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> /P -4 >>`);
    encryption = ` /Encrypt ${encryptionId} 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>]`;
  }
  const stream = (dictionary, bytes) => {
    if (fileKey) {
      const objectId = Buffer.alloc(5);
      objectId.writeUIntLE(objects.length + 1, 0, 3);
      bytes = rc4(md5(fileKey, objectId).subarray(0, 10), bytes);
    }
    return add(Buffer.concat([
      Buffer.from(`<< /Length ${bytes.length} ${dictionary} >>\nstream\n`), bytes, Buffer.from('\nendstream'),
    ]));
  };
  const references = [];
  for (const { lines = [], jpeg, width = 612, height = 420 } of pages) {
    const image = jpeg && stream(`/Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg.bytes);
    const commands = [];
    if (image) commands.push(`q ${width} 0 0 ${height} 0 0 cm /Scan Do Q`);
    for (const [index, line] of lines.entries()) {
      commands.push(`BT /F1 18 Tf 40 ${height - 55 - 45 * index} Td (${literal(line)}) Tj ET`);
    }
    const contents = stream('', Buffer.from(commands.join('\n')));
    const page = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R >> ${image ? `/XObject << /Scan ${image} 0 R >>` : ''} >> /Contents ${contents} 0 R >>`);
    references.push(`${page} 0 R`);
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Count ${references.length} /Kids [${references.join(' ')}] >>`;
  const parts = [Buffer.from('%PDF-1.4\n')];
  let offset = parts[0].length;
  const xref = ['0000000000 65535 f '];
  for (const [index, body] of objects.entries()) {
    xref.push(`${String(offset).padStart(10, '0')} 00000 n `);
    const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(body), Buffer.from('\nendobj\n')]);
    parts.push(object);
    offset += object.length;
  }
  parts.push(Buffer.from(`xref\n0 ${xref.length}\n${xref.join('\n')}\ntrailer\n<< /Size ${xref.length} /Root 1 0 R${encryption} >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(parts);
}
