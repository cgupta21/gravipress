export const OPFS_TEMP_DIR_NAME = 'gravipress-temp-media';
export const OPFS_ORPHAN_MAX_AGE_MS = 6 * 60 * 60 * 1000; // Fallback when Web Locks unavailable

const OPFS_FILE_RE = /^gp-(\d+)-[a-z0-9-]+\.webm$/;

export function acquireOpfsFileLock(filename, locksObj = globalThis.navigator?.locks) {
  if (!filename || !locksObj || typeof locksObj.request !== 'function') {
    return () => {};
  }
  let releaseFn = null;
  const holdPromise = new Promise((resolve) => {
    releaseFn = resolve;
  });
  locksObj
    .request(`gravipress-opfs-${filename}`, { mode: 'exclusive' }, () => holdPromise)
    .catch(() => {});
  return () => {
    if (releaseFn) {
      releaseFn();
      releaseFn = null;
    }
  };
}

export async function detectOpfsSupport(storageObj = globalThis.navigator?.storage) {
  if (!storageObj || typeof storageObj.getDirectory !== 'function') {
    return false;
  }
  try {
    const root = await storageObj.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_TEMP_DIR_NAME, { create: true });
    const probeName = `gp-${Date.now()}-probe.tmp`;
    const handle = await dir.getFileHandle(probeName, { create: true });
    if (typeof handle.createSyncAccessHandle === 'function') {
      const access = await handle.createSyncAccessHandle();
      access.close();
      await dir.removeEntry(probeName).catch(() => {});
      return true;
    }
    await dir.removeEntry(probeName).catch(() => {});
    return false;
  } catch {
    return false;
  }
}

export async function cleanupOrphanedTempFiles({
  storageObj = globalThis.navigator?.storage,
  locksObj = globalThis.navigator?.locks,
  activeFilenames = new Set(),
  now = Date.now(),
  maxAgeMs = OPFS_ORPHAN_MAX_AGE_MS,
} = {}) {
  if (!storageObj || typeof storageObj.getDirectory !== 'function') {
    return 0;
  }
  let removed = 0;
  try {
    const root = await storageObj.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_TEMP_DIR_NAME, { create: false });
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== 'file' || activeFilenames.has(name)) continue;
      if (!OPFS_FILE_RE.test(name)) continue;

      if (locksObj && typeof locksObj.request === 'function') {
        let deleted = false;
        await locksObj
          .request(
            `gravipress-opfs-${name}`,
            { mode: 'exclusive', ifAvailable: true },
            async (lock) => {
              if (!lock) return;
              await dir.removeEntry(name).catch(() => {});
              deleted = true;
            }
          )
          .catch(() => {});
        if (deleted) removed += 1;
      } else {
        const match = OPFS_FILE_RE.exec(name);
        const createdAt = Number(match[1]);
        if (Number.isFinite(createdAt) && now - createdAt >= maxAgeMs) {
          await dir.removeEntry(name).catch(() => {});
          removed += 1;
        }
      }
    }
  } catch {
    // Directory may not exist yet; ignore.
  }
  return removed;
}

export async function deleteOpfsTempFile(
  filename,
  storageObj = globalThis.navigator?.storage
) {
  if (!filename || !storageObj || typeof storageObj.getDirectory !== 'function') {
    return false;
  }
  try {
    const root = await storageObj.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_TEMP_DIR_NAME, { create: false });
    await dir.removeEntry(filename);
    return true;
  } catch {
    return false;
  }
}

export async function createOpfsStreamWriter(
  opId,
  {
    maxOutputBytes,
    expectedMinFreeBytes = 0,
    storageObj = globalThis.navigator?.storage,
    activeFilenames = null,
  } = {}
) {
  if (!storageObj || typeof storageObj.getDirectory !== 'function') {
    throw new Error('OPFS temporary storage is unavailable.');
  }

  if (expectedMinFreeBytes > 0 && typeof storageObj.estimate === 'function') {
    try {
      const est = await storageObj.estimate();
      if (
        typeof est?.quota === 'number' &&
        typeof est?.usage === 'number' &&
        est.quota - est.usage < expectedMinFreeBytes
      ) {
        throw new Error(
          'Insufficient browser temporary storage quota for large-video output.'
        );
      }
    } catch (err) {
      if (err?.message?.includes('Insufficient browser temporary storage')) {
        throw err;
      }
    }
  }

  const root = await storageObj.getDirectory();
  const dir = await root.getDirectoryHandle(OPFS_TEMP_DIR_NAME, { create: true });
  const rand = Math.random().toString(36).slice(2, 8);
  const filename = `gp-${Date.now()}-${opId}-${rand}.webm`;
  activeFilenames?.add(filename);

  let fileHandle = null;
  let accessHandle = null;
  let closed = false;
  let maxWrittenEnd = 0;

  try {
    fileHandle = await dir.getFileHandle(filename, { create: true });
    accessHandle = await fileHandle.createSyncAccessHandle();
  } catch (err) {
    activeFilenames?.delete(filename);
    await dir.removeEntry(filename).catch(() => {});
    if (err?.name === 'QuotaExceededError') {
      throw new Error('Browser temporary storage quota exceeded.');
    }
    throw new Error(err?.message || 'Unable to open OPFS temporary output file.');
  }

  const closeHandle = () => {
    if (accessHandle && !closed) {
      closed = true;
      try {
        accessHandle.flush();
      } catch {
        // Ignore flush error on close.
      }
      try {
        accessHandle.close();
      } catch {
        // Ignore close error.
      }
    }
  };

  const cleanup = async () => {
    closeHandle();
    activeFilenames?.delete(filename);
    await dir.removeEntry(filename).catch(() => {});
  };

  const writable = new WritableStream(
    {
      write(chunk) {
        if (!chunk || chunk.type !== 'write' || !(chunk.data instanceof Uint8Array)) {
          throw new Error('Invalid stream chunk.');
        }
        const position = chunk.position;
        if (!Number.isFinite(position) || position < 0) {
          throw new Error('Invalid stream write position.');
        }
        const data = chunk.data;
        const endOffset = position + data.byteLength;
        if (typeof maxOutputBytes === 'number' && endOffset > maxOutputBytes) {
          throw new Error('Generated video output exceeds the 500 MiB limit.');
        }

        let written = 0;
        while (written < data.byteLength) {
          let n = 0;
          try {
            n = accessHandle.write(data.subarray(written), {
              at: position + written,
            });
          } catch (err) {
            if (err?.name === 'QuotaExceededError') {
              throw new Error('Browser temporary storage quota exceeded during encoding.');
            }
            throw err;
          }
          if (!Number.isFinite(n) || n <= 0) {
            throw new Error('OPFS partial write made no progress.');
          }
          written += n;
        }
        if (endOffset > maxWrittenEnd) {
          maxWrittenEnd = endOffset;
        }
      },
      close() {
        closeHandle();
      },
      async abort() {
        await cleanup();
      },
    },
    {
      highWaterMark: 32 * 1024 * 1024,
      size(chunk) {
        return chunk?.data?.byteLength || 0;
      },
    }
  );

  return {
    filename,
    writable,
    getBytesWritten: () => maxWrittenEnd,
    async finalize() {
      closeHandle();
      const file = await fileHandle.getFile();
      return { file, filename };
    },
    cleanup,
  };
}
