const DEFAULT_TIMEOUT_MS = 60_000;
const VIDEO_PROGRESS_WATCHDOG_MS = 180_000;
const VIDEO_ABSOLUTE_TIMEOUT_MS = 30 * 60 * 1000;
const CANCEL_GRACE_MS = 300;

let nextRequestId = 1;

function runWorkerTask(
  type,
  payload = {},
  {
    signal,
    onProgress,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    watchdogMs = 0,
  } = {}
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Media operation cancelled.'));
      return;
    }

    const id = nextRequestId++;
    const worker = new Worker(
      new URL('../workers/native-media.worker.js', import.meta.url),
      { type: 'module' }
    );

    let settled = false;
    let absoluteTimer = null;
    let watchdogTimer = null;
    let cancelGraceTimer = null;
    let lastProgressValue = -1;

    const cleanup = () => {
      if (absoluteTimer) clearTimeout(absoluteTimer);
      if (watchdogTimer) clearTimeout(watchdogTimer);
      if (cancelGraceTimer) clearTimeout(cancelGraceTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const armWatchdog = () => {
      if (watchdogMs <= 0) return;
      if (watchdogTimer) clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Media operation stalled without progress.'));
      }, watchdogMs);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        worker.postMessage({ type: 'CANCEL', id });
      } catch {
        // Ignore postMessage errors during abort.
      }
      cancelGraceTimer = setTimeout(() => {
        cleanup();
      }, CANCEL_GRACE_MS);
      reject(new Error('Media operation cancelled.'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    absoluteTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Media operation timed out.'));
    }, timeoutMs);

    armWatchdog();

    worker.addEventListener('message', (event) => {
      const msg = event.data || {};
      if (msg.id !== id) return;
      if (msg.type === 'PROGRESS') {
        if (typeof msg.progress === 'number' && msg.progress > lastProgressValue) {
          lastProgressValue = msg.progress;
          armWatchdog();
        }
        onProgress?.(msg.progress);
      } else if (msg.type === 'CAPABILITIES') {
        settled = true;
        cleanup();
        resolve(msg.capabilities);
      } else if (msg.type === 'CLEANED') {
        settled = true;
        cleanup();
        resolve(true);
      } else if (msg.type === 'RESULT') {
        settled = true;
        cleanup();
        resolve({
          file: msg.file || null,
          bytes: msg.bytes || null,
          outputSize: msg.outputSize ?? msg.file?.size ?? msg.bytes?.byteLength ?? 0,
          tempFilename: msg.tempFilename || null,
          mimeType: msg.mimeType,
          duration: msg.duration,
          videoTrackCount: msg.videoTrackCount,
          audioTrackCount: msg.audioTrackCount,
        });
      } else if (msg.type === 'ERROR') {
        settled = true;
        cleanup();
        reject(new Error(msg.message));
      }
    });

    worker.addEventListener('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(err?.message || 'Media worker error.'));
    });

    worker.postMessage({ type, id, ...payload });
  });
}

export function detectMediaCapabilities() {
  return runWorkerTask('DETECT_CAPABILITIES');
}

export function cleanupTempMediaFile(tempFilename) {
  if (!tempFilename) return Promise.resolve(false);
  return runWorkerTask(
    'CLEANUP_TEMP',
    { tempFilename },
    { timeoutMs: 5_000 }
  ).catch(() => false);
}

export function compressVideoToWebM(file, options = {}) {
  const {
    signal,
    onProgress,
    timeoutMs = VIDEO_ABSOLUTE_TIMEOUT_MS,
    watchdogMs = VIDEO_PROGRESS_WATCHDOG_MS,
    ...workerOptions
  } = options;
  return runWorkerTask(
    'COMPRESS_VIDEO',
    { file, options: workerOptions },
    { signal, onProgress, timeoutMs, watchdogMs }
  );
}

export function compressAudio(file, options = {}) {
  const { signal, onProgress, timeoutMs, ...workerOptions } = options;
  return runWorkerTask(
    'COMPRESS_AUDIO',
    { file, options: workerOptions },
    { signal, onProgress, timeoutMs }
  );
}
