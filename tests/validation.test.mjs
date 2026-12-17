import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  InputError, isUuid, MAX_FILE_BYTES, memberName, readForm, reportMetadata, validateFile,
} from '../src/lib/validation.ts';

const person = '11111111-1111-4111-8111-111111111111';
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
function heif(brand) {
  const bytes = Buffer.alloc(32);
  bytes.writeUInt32BE(24, 0);
  bytes.write('ftyp', 4);
  bytes.write(brand, 8);
  return bytes;
}

test('Family names are normalised and empty/overlong/control names are rejected', () => {
  assert.equal(memberName('  Alex   Smith '), 'Alex Smith');
  for (const name of ['', '  ', 'a'.repeat(81), 'Alex\u0000']) {
    assert.throws(() => memberName(name), InputError);
  }
  assert.equal(memberName('a'.repeat(80)).length, 80);
});

test('Report metadata validates person, real dates, and allowed types', () => {
  const form = new FormData();
  form.set('person', person);
  form.set('date', '2024-02-29');
  form.set('type', 'lab-report');
  assert.deepEqual(reportMetadata(form), { personId: person, date: '2024-02-29', type: 'lab-report' });
  for (const invalid of ['2025-02-29', '2026-04-31', '0000-01-01', '2026-13-01', 'yesterday', '']) {
    form.set('date', invalid);
    assert.throws(() => reportMetadata(form), InputError);
  }
  form.set('date', '2026-12-11');
  form.set('type', '__proto__');
  assert.throws(() => reportMetadata(form), InputError);
  form.set('type', 'prescription');
  form.set('person', '../../other');
  assert.throws(() => reportMetadata(form), InputError);
  assert.equal(isUuid(person), true);
  assert.equal(isUuid('not-a-person'), false);
});

test('PDF and supported image signatures are accepted with matching extension and MIME', async () => {
  const fixtures = [
    [pdf, 'report.pdf', 'application/pdf'],
    [png, 'image.png', 'image/png'],
    [Buffer.from('GIF89a' + '\x01\x00\x01\x00\x80\x00\x00' + '\x00'.repeat(20)), 'image.gif', 'image/gif'],
    [Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==', 'base64'), 'image.jpeg', 'image/jpeg'],
    [Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ' + '\x00'.repeat(20)), 'image.webp', 'image/webp'],
  ];
  for (const [bytes, name, mime] of fixtures) {
    const result = await validateFile(new File([bytes], name, { type: mime }));
    assert.equal(result.mime, mime);
    assert.equal(result.fileName, name);
  }
  assert.equal((await validateFile(new File([pdf], 'REPORT.PDF'))).mime, 'application/pdf');
});

test('HEIC and HEIF image signatures are accepted with either image extension', async () => {
  for (const [brand, mime] of [['heic', 'image/heic'], ['mif1', 'image/heif']]) {
    for (const extension of ['heic', 'heif']) {
      const result = await validateFile(new File([heif(brand)], `iphone.${extension}`, { type: mime }));
      assert.equal(result.mime, mime);
      assert.equal(result.extension, extension);
    }
  }
});

test('Disallowed, spoofed, mismatched, missing, and empty documents are rejected', async () => {
  for (const value of [
    null,
    'report.pdf',
    new File([], 'empty.pdf'),
    new File(['<html>not a PDF</html>'], 'fake.pdf', { type: 'application/pdf' }),
    new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'image.svg', { type: 'image/svg+xml' }),
    new File([pdf], 'report.exe', { type: 'application/pdf' }),
    new File([png], 'report.pdf', { type: 'application/pdf' }),
    new File([pdf], 'report.pdf', { type: 'text/html' }),
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'truncated.png'),
  ]) {
    await assert.rejects(() => validateFile(value), InputError);
  }
});

test('The exact 10 MB limit is accepted and one byte over it is rejected', async () => {
  const bytes = new Uint8Array(MAX_FILE_BYTES);
  bytes.set(pdf);
  assert.equal((await validateFile(new File([bytes], 'limit.pdf'))).bytes.byteLength, MAX_FILE_BYTES);
  await assert.rejects(
    () => validateFile(new File([bytes, new Uint8Array(1)], 'too-large.pdf')),
    /10 MB or smaller/,
  );
});

test('Filenames are made safe and bounded', async () => {
  const result = await validateFile(new File([pdf], '../bad\\name\u0000' + 'x'.repeat(210) + '.pdf'));
  assert.equal(result.fileName.length, 200);
  assert.doesNotMatch(result.fileName, /[/\\\u0000]/);
  const unicode = await validateFile(new File([pdf], '\u{1f4c4}'.repeat(210) + '.pdf'));
  assert.equal([...unicode.fileName].length, 200);
  assert.doesNotThrow(() => encodeURIComponent(unicode.fileName));
});

test('Form reader handles valid forms and rejects oversized and malformed input', async () => {
  const request = new Request('http://localhost/family/', {
    method: 'POST',
    body: new URLSearchParams({ name: 'Alex' }),
  });
  assert.equal((await readForm(request)).get('name'), 'Alex');
  await assert.rejects(() => readForm(new Request('http://localhost/', {
    method: 'POST', body: 'x'.repeat(101),
  }), 100), /too large/);
  await assert.rejects(() => readForm(new Request('http://localhost/', {
    method: 'POST', headers: { 'content-length': '101' }, body: 'x',
  }), 100), /too large/);
  await assert.rejects(() => readForm(new Request('http://localhost/', {
    method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=broken' }, body: 'bad',
  })), /could not be read/);
});
