import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_LIMITS,
  VIDEO_LIMITS,
  validateMediaInputFile,
} from '../src/config/media-limits.js';
import { PDF_LIMITS } from '../src/config/compression-presets.js';
import { IMAGE_LIMITS } from '../src/config/image-presets.js';
import { BATCH_LIMITS } from '../src/config/batch-limits.js';
import { ARCHIVE_LIMITS } from '../src/config/archive-presets.js';
import {
  cleanupOrphanedTempFiles,
  createOpfsStreamWriter,
  detectOpfsSupport,
} from '../src/utils/opfs-temp-storage.js';

function createMockStorage({
  quota = 2 * 1024 * 1024 * 1024,
  usage = 0,
  partialStep = null,
  throwQuotaOnWrite = false,
  noSyncAccess = false,
} = {}) {
  const files = new Map();

  const dirHandle = {
    async getFileHandle(name, { create = false } = {}) {
      if (!files.has(name)) {
        if (!create) throw new Error('NotFoundError');
        files.set(name, new Map());
      }
      const chunks = files.get(name);
      if (noSyncAccess) {
        return { kind: 'file' };
      }
      return {
        kind: 'file',
        async createSyncAccessHandle() {
          let closed = false;
          return {
            write(data, { at = 0 } = {}) {
              if (closed) throw new Error('Closed');
              if (throwQuotaOnWrite) {
                const err = new Error('Quota exceeded');
                err.name = 'QuotaExceededError';
                throw err;
              }
              const toWrite = partialStep ? Math.min(partialStep, data.byteLength) : data.byteLength;
              for (let i = 0; i < toWrite; i += 1) {
                chunks.set(at + i, data[i]);
              }
              return toWrite;
            },
            flush() {},
            close() {
              closed = true;
            },
          };
        },
        async getFile() {
          let maxEnd = 0;
          for (const k of chunks.keys()) {
            if (k + 1 > maxEnd) maxEnd = k + 1;
          }
          const out = new Uint8Array(maxEnd);
          for (const [k, v] of chunks.entries()) {
            out[k] = v;
          }
          return new File([out], name, { type: 'video/webm' });
        },
      };
    },
    async removeEntry(name) {
      files.delete(name);
    },
    async *entries() {
      for (const name of files.keys()) {
        yield [name, { kind: 'file' }];
      }
    },
  };

  return {
    files,
    storage: {
      async estimate() {
        return { quota, usage };
      },
      async getDirectory() {
        return {
          async getDirectoryHandle() {
            return dirHandle;
          },
        };
      },
    },
  };
}

test('video and independent non-video limits are enforced', () => {
  assert.equal(VIDEO_LIMITS.maxFileSizeBytes, 524_288_000);
  assert.equal(VIDEO_LIMITS.maxOutputBytes, 524_288_000);
  assert.equal(AUDIO_LIMITS.maxFileSizeBytes, 104_857_600);
  assert.equal(PDF_LIMITS.maxFileSizeBytes, 104_857_600);
  assert.equal(IMAGE_LIMITS.maxFileSizeBytes, 52_428_800);
  assert.equal(BATCH_LIMITS.maxTotalInputBytes, 104_857_600);
  assert.equal(ARCHIVE_LIMITS.maxTotalInputBytes, 104_857_600);

  assert.doesNotThrow(() =>
    validateMediaInputFile({ size: 524_288_000 }, 'video', { opfsAvailable: true })
  );
  assert.throws(
    () => validateMediaInputFile({ size: 524_288_001 }, 'video', { opfsAvailable: true }),
    /500 MiB/
  );
  assert.throws(
    () => validateMediaInputFile({ size: 104_857_601 }, 'video', { opfsAvailable: false }),
    /OPFS/
  );
  assert.throws(
    () => validateMediaInputFile({ size: 104_857_601 }, 'audio'),
    /100 MiB/
  );
});

test('OPFS capability detection handles supported and unsupported environments', async () => {
  const ok = createMockStorage();
  assert.equal(await detectOpfsSupport(ok.storage), true);

  const noSync = createMockStorage({ noSyncAccess: true });
  assert.equal(await detectOpfsSupport(noSync.storage), false);
  assert.equal(await detectOpfsSupport(null), false);
});

test('OPFS stream writer handles positional writes, partial writes, and cleanup', async () => {
  const mock = createMockStorage({ partialStep: 3 });
  const active = new Set();
  const writer = await createOpfsStreamWriter(1, {
    maxOutputBytes: 1024,
    storageObj: mock.storage,
    activeFilenames: active,
  });

  const w = writer.writable.getWriter();
  await w.write({ type: 'write', position: 4, data: new Uint8Array([10, 20, 30, 40, 50]) });
  await w.write({ type: 'write', position: 0, data: new Uint8Array([1, 2, 3, 4]) });
  await w.close();

  const { file } = await writer.finalize();
  assert.equal(file.size, 9);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array([1, 2, 3, 4, 10, 20, 30, 40, 50]));

  await writer.cleanup();
  assert.equal(mock.files.size, 0);
  assert.equal(active.size, 0);
});

test('OPFS stream writer enforces output size limit during writing and quota errors', async () => {
  const mock = createMockStorage();
  const writer = await createOpfsStreamWriter(2, {
    maxOutputBytes: 8,
    storageObj: mock.storage,
  });
  const w = writer.writable.getWriter();
  await assert.rejects(
    () => w.write({ type: 'write', position: 5, data: new Uint8Array([1, 2, 3, 4]) }),
    /500 MiB/
  );
  await writer.cleanup();

  const lowQuota = createMockStorage({ quota: 1000, usage: 900 });
  await assert.rejects(
    () =>
      createOpfsStreamWriter(3, {
        maxOutputBytes: 1024,
        expectedMinFreeBytes: 500,
        storageObj: lowQuota.storage,
      }),
    /Insufficient browser temporary storage/
  );

  const writeQuota = createMockStorage({ throwQuotaOnWrite: true });
  const wq = await createOpfsStreamWriter(4, {
    maxOutputBytes: 1024,
    storageObj: writeQuota.storage,
  });
  await assert.rejects(
    () => wq.writable.getWriter().write({ type: 'write', position: 0, data: new Uint8Array([1, 2]) }),
    /quota exceeded/i
  );
  await wq.cleanup();
});

test('multi-tab isolation preserves active and recent temp files while cleaning old orphans', async () => {
  const mock = createMockStorage();
  const now = 1_700_000_000_000;
  mock.files.set(`gp-${now - 10_000}-tab2-abc.webm`, new Map()); // recent other tab
  mock.files.set(`gp-${now - 7 * 3600 * 1000}-old-xyz.webm`, new Map()); // expired orphan
  mock.files.set(`gp-${now - 8 * 3600 * 1000}-active-111.webm`, new Map()); // active in current session

  const removed = await cleanupOrphanedTempFiles({
    storageObj: mock.storage,
    locksObj: null,
    activeFilenames: new Set([`gp-${now - 8 * 3600 * 1000}-active-111.webm`]),
    now,
  });

  assert.equal(removed, 1);
  assert.equal(mock.files.has(`gp-${now - 10_000}-tab2-abc.webm`), true);
  assert.equal(mock.files.has(`gp-${now - 8 * 3600 * 1000}-active-111.webm`), true);
  assert.equal(mock.files.has(`gp-${now - 7 * 3600 * 1000}-old-xyz.webm`), false);
});

import { compressVideoToWebM } from '../src/engines/native-media-engine.js';
import { acquireOpfsFileLock } from '../src/utils/opfs-temp-storage.js';

function withMockWorker(handler, fn) {
  const OrigWorker = globalThis.Worker;
  class MockWorker {
    constructor() {
      this._listeners = new Map();
      this.terminated = false;
    }
    addEventListener(type, cb) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(cb);
    }
    emit(type, data) {
      for (const cb of this._listeners.get(type) || []) cb({ data });
    }
    postMessage(msg) {
      handler(msg, this);
    }
    terminate() {
      this.terminated = true;
    }
  }
  globalThis.Worker = MockWorker;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.Worker = OrigWorker;
    });
}

test('progress watchdog triggers on stall and ignores repeated identical progress', async () => {
  await withMockWorker(
    (msg, w) => {
      if (msg.type === 'COMPRESS_VIDEO') {
        const t = setInterval(() => {
          if (!w.terminated) w.emit('message', { type: 'PROGRESS', id: msg.id, progress: 0.25 });
        }, 25);
        setTimeout(() => clearInterval(t), 400);
      }
    },
    async () => {
      await assert.rejects(
        () =>
          compressVideoToWebM(new File([new Uint8Array(8)], 'a.webm'), {
            watchdogMs: 120,
            timeoutMs: 2000,
          }),
        /stalled without progress/
      );
    }
  );
});

test('absolute timeout triggers even when progress advances', async () => {
  await withMockWorker(
    (msg, w) => {
      if (msg.type === 'COMPRESS_VIDEO') {
        let p = 0.05;
        const t = setInterval(() => {
          p += 0.05;
          if (!w.terminated) w.emit('message', { type: 'PROGRESS', id: msg.id, progress: p });
        }, 30);
        setTimeout(() => clearInterval(t), 400);
      }
    },
    async () => {
      await assert.rejects(
        () =>
          compressVideoToWebM(new File([new Uint8Array(8)], 'b.webm'), {
            watchdogMs: 500,
            timeoutMs: 130,
          }),
        /timed out/
      );
    }
  );
});

test('cancellation ignores stale worker messages and Web Lock prevents orphan deletion', async () => {
  const controller = new AbortController();
  await withMockWorker(
    (msg, w) => {
      if (msg.type === 'COMPRESS_VIDEO') {
        setTimeout(() => controller.abort(), 20);
        setTimeout(() => {
          w.emit('message', { type: 'RESULT', id: msg.id, bytes: new Uint8Array([1, 2]) });
        }, 40);
      }
    },
    async () => {
      await assert.rejects(
        () => compressVideoToWebM(new File([new Uint8Array(8)], 'c.webm'), { signal: controller.signal }),
        /cancelled/
      );
    }
  );

  const heldLocks = new Set();
  const mockLocks = {
    async request(name, opts, cb) {
      if (typeof opts === 'function') { cb = opts; opts = {}; }
      if (opts?.ifAvailable && heldLocks.has(name)) return cb(null);
      heldLocks.add(name);
      try {
        return await cb({ name });
      } finally {
        heldLocks.delete(name);
      }
    },
  };
  const mock = createMockStorage();
  const activeName = 'gp-1700000000000-1-abc.webm';
  const orphanName = 'gp-1700000000000-2-def.webm';
  mock.files.set(activeName, new Map());
  mock.files.set(orphanName, new Map());

  const release = acquireOpfsFileLock(activeName, mockLocks);
  const removed = await cleanupOrphanedTempFiles({ storageObj: mock.storage, locksObj: mockLocks });
  assert.equal(removed, 1);
  assert.equal(mock.files.has(activeName), true);
  assert.equal(mock.files.has(orphanName), false);
  release();
});

import { validateMediaDuration } from '../src/config/media-limits.js';

test('extended 600s video duration and unchanged 300s audio duration limits', () => {
  assert.equal(VIDEO_LIMITS.maxDurationSec, 600);
  assert.equal(VIDEO_LIMITS.maxInspectionPackets, 120_000);
  assert.equal(AUDIO_LIMITS.maxDurationSec, 300);

  assert.doesNotThrow(() => validateMediaDuration(300, 'video'));
  assert.doesNotThrow(() => validateMediaDuration(301, 'video'));
  assert.doesNotThrow(() => validateMediaDuration(600, 'video'));
  assert.throws(() => validateMediaDuration(600.1, 'video'), /600s limit/);

  assert.doesNotThrow(() => validateMediaDuration(300, 'audio'));
  assert.throws(() => validateMediaDuration(301, 'audio'), /300s limit/);
});
