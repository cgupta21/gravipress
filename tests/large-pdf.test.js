import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { PDF_LIMITS } from '../src/config/compression-presets.js';
import { VIDEO_LIMITS, AUDIO_LIMITS } from '../src/config/media-limits.js';
import { IMAGE_LIMITS } from '../src/config/image-presets.js';
import { BATCH_LIMITS } from '../src/config/batch-limits.js';
import { ARCHIVE_LIMITS } from '../src/config/archive-presets.js';
import { validatePdfFile } from '../src/utils/file-utils.js';
import { compressPdf } from '../src/engines/pdf-compressor.js';

const PDF_HEADER = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

test('single-PDF limit is 250 MiB while non-PDF limits remain unchanged', () => {
  assert.equal(PDF_LIMITS.maxFileSizeBytes, 262_144_000);
  assert.equal(PDF_LIMITS.maxPageCount, 200);
  assert.equal(VIDEO_LIMITS.maxFileSizeBytes, 524_288_000);
  assert.equal(VIDEO_LIMITS.maxDurationSec, 600);
  assert.equal(AUDIO_LIMITS.maxFileSizeBytes, 104_857_600);
  assert.equal(IMAGE_LIMITS.maxFileSizeBytes, 52_428_800);
  assert.equal(BATCH_LIMITS.maxTotalInputBytes, 104_857_600);
  assert.equal(ARCHIVE_LIMITS.maxTotalInputBytes, 104_857_600);
});

test('validatePdfFile accepts 100 MiB and 250 MiB PDFs and rejects 250 MiB + 1 byte', () => {
  const ok100 = validatePdfFile(
    { name: '100mib.pdf', size: 100 * 1024 * 1024 },
    Object.assign(new Uint8Array(16), PDF_HEADER)
  );
  assert.equal(ok100.valid, true);

  // Use a lightweight byte-length proxy check via subarray/length check
  const fake250 = new Uint8Array(8);
  fake250.set(PDF_HEADER);
  Object.defineProperty(fake250, 'length', { value: 262_144_000 });
  const ok250 = validatePdfFile({ name: '250mib.pdf', size: 262_144_000 }, fake250);
  assert.equal(ok250.valid, true);

  const fake250Plus1 = new Uint8Array(8);
  fake250Plus1.set(PDF_HEADER);
  Object.defineProperty(fake250Plus1, 'length', { value: 262_144_001 });
  const over250 = validatePdfFile(
    { name: 'over250.pdf', size: 262_144_001 },
    fake250Plus1
  );
  assert.equal(over250.valid, false);
  assert.match(over250.error, /250/);
});

test('compressPdf enforces maxPageCount (200 pages)', async () => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 201; i++) {
    doc.addPage([200, 200]);
  }
  const bytes = await doc.save();

  await assert.rejects(
    () => compressPdf(bytes, 'Light'),
    (err) => /200/.test(err.message)
  );
});

test('compressPdf respects AbortSignal cancellation', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  const bytes = await doc.save();

  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    () => compressPdf(bytes, 'Light', { signal: controller.signal }),
    (err) => err.name === 'AbortError' || /abort|cancel/i.test(err.message)
  );
});
