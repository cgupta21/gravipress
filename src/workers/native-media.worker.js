import {
  ALL_FORMATS,
  BlobSource,
  BufferSource,
  BufferTarget,
  Conversion,
  EncodedPacketSink,
  Input,
  OggOutputFormat,
  Output,
  StreamTarget,
  WavOutputFormat,
  WebMOutputFormat,
} from 'mediabunny';
import {
  AUDIO_LIMITS,
  VIDEO_LIMITS,
  validateMediaInputFile,
} from '../config/media-limits.js';
import {
  acquireOpfsFileLock,
  cleanupOrphanedTempFiles,
  createOpfsStreamWriter,
  deleteOpfsTempFile,
  detectOpfsSupport,
} from '../utils/opfs-temp-storage.js';

let activeConversion = null;
let activeWriter = null;
const activeSessionFiles = new Set();

async function detectCapabilities() {
  const hasWebCodecs =
    typeof VideoDecoder !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof AudioDecoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined';

  const checkVideo = async (codec) => {
    if (!hasWebCodecs) return false;
    try {
      const res = await VideoEncoder.isConfigSupported({
        codec,
        width: 640,
        height: 360,
        bitrate: 500_000,
        framerate: 30,
      });
      return Boolean(res?.supported);
    } catch {
      return false;
    }
  };

  const checkAudio = async (codec) => {
    if (!hasWebCodecs) return false;
    try {
      const res = await AudioEncoder.isConfigSupported({
        codec,
        sampleRate: 48_000,
        numberOfChannels: 2,
        bitrate: 96_000,
      });
      return Boolean(res?.supported);
    } catch {
      return false;
    }
  };

  const [vp8, vp9, opus] = await Promise.all([
    checkVideo('vp8'),
    checkVideo('vp09.00.10.08'),
    checkAudio('opus'),
  ]);

  return { webCodecs: hasWebCodecs, vp8, vp9, opus, wav: true };
}

async function resolveBoundedDuration(
  input,
  {
    maxDurationSec = VIDEO_LIMITS.maxDurationSec,
    maxPackets = VIDEO_LIMITS.maxInspectionPackets,
  } = {}
) {
  let duration = 0;
  try {
    duration = await input.computeDuration();
  } catch {
    duration = 0;
  }
  if (Number.isFinite(duration) && duration > 0) {
    return duration;
  }

  const tracks = [
    ...(await input.getVideoTracks()),
    ...(await input.getAudioTracks()),
  ];
  if (tracks.length === 0) return 0;

  let maxEnd = 0;
  let count = 0;
  const sink = new EncodedPacketSink(tracks[0]);
  for await (const packet of sink.packets()) {
    count += 1;
    if (count > maxPackets) {
      throw new Error('Media packet count exceeds safe inspection limit.');
    }
    const end = packet.timestamp + (packet.duration || 0);
    if (end > maxEnd) maxEnd = end;
    if (maxEnd > maxDurationSec) {
      throw new Error(`Media duration exceeds ${maxDurationSec}s limit.`);
    }
  }
  return maxEnd;
}

async function validateOutputMedia(
  outputData,
  {
    maxOutputBytes = VIDEO_LIMITS.maxOutputBytes,
    maxDurationSec = VIDEO_LIMITS.maxDurationSec,
    maxPackets = VIDEO_LIMITS.maxInspectionPackets,
  } = {}
) {
  const size =
    outputData instanceof Blob ? outputData.size : outputData?.byteLength || 0;
  if (size <= 0) {
    throw new Error('Generated media output is empty.');
  }
  if (size > maxOutputBytes) {
    throw new Error(
      `Generated media output exceeds the ${Math.round(maxOutputBytes / 1048576)} MiB limit.`
    );
  }
  const source =
    outputData instanceof Blob
      ? new BlobSource(outputData)
      : new BufferSource(outputData);
  const verifyInput = new Input({
    source,
    formats: ALL_FORMATS,
  });
  const duration = await resolveBoundedDuration(verifyInput, {
    maxDurationSec,
    maxPackets,
  });
  const videoTracks = await verifyInput.getVideoTracks();
  const audioTracks = await verifyInput.getAudioTracks();
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Generated output has invalid duration.');
  }
  return {
    duration,
    videoTrackCount: videoTracks.length,
    audioTrackCount: audioTracks.length,
  };
}

async function handleVideoCompression(id, file, options = {}) {
  const opfsAvailable = await detectOpfsSupport();
  validateMediaInputFile(file, 'video', { opfsAvailable });

  const {
    codec = 'vp9',
    bitrate = 400_000,
    audioBitrate = 64_000,
    maxWidth = 640,
  } = options;

  if (codec !== 'vp8' && codec !== 'vp9') {
    throw new Error(`Unsupported video codec "${codec}". Only VP8 and VP9 WebM are supported.`);
  }

  const caps = await detectCapabilities();
  if (!caps.webCodecs || (codec === 'vp9' && !caps.vp9) || (codec === 'vp8' && !caps.vp8)) {
    throw new Error(`Browser does not support native ${codec.toUpperCase()} WebCodecs encoding.`);
  }

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const duration = await resolveBoundedDuration(input, {
    maxDurationSec: VIDEO_LIMITS.maxDurationSec,
    maxPackets: VIDEO_LIMITS.maxInspectionPackets,
  });
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Malformed or empty media container.');
  }
  if (duration > VIDEO_LIMITS.maxDurationSec) {
    throw new Error(`Media duration exceeds ${VIDEO_LIMITS.maxDurationSec}s limit.`);
  }

  const videoTracks = await input.getVideoTracks();
  if (videoTracks.length === 0) {
    throw new Error('No video track found in input file.');
  }
  const firstVideo = videoTracks[0];
  if (
    firstVideo.codedWidth > VIDEO_LIMITS.maxDimensionPx ||
    firstVideo.codedHeight > VIDEO_LIMITS.maxDimensionPx
  ) {
    throw new Error(`Input video resolution exceeds ${VIDEO_LIMITS.maxDimensionPx}px limit.`);
  }

  if (opfsAvailable) {
    await cleanupOrphanedTempFiles({ activeFilenames: activeSessionFiles });
    const writer = await createOpfsStreamWriter(id, {
      maxOutputBytes: VIDEO_LIMITS.maxOutputBytes,
      expectedMinFreeBytes: Math.min(file.size, 64 * 1024 * 1024),
      activeFilenames: activeSessionFiles,
    });
    const releaseWorkerLock = acquireOpfsFileLock(writer.filename);
    activeWriter = writer;

    const target = new StreamTarget(writer.writable, { chunked: true });
    const output = new Output({ format: new WebMOutputFormat(), target });

    const conversion = await Conversion.init({
      input,
      output,
      video: {
        codec,
        bitrate,
        width: Math.min(maxWidth, VIDEO_LIMITS.maxDimensionPx),
        fit: 'contain',
      },
      audio: caps.opus ? { codec: 'opus', bitrate: audioBitrate } : { discard: true },
    });

    if (!conversion.isValid) {
      await writer.cleanup();
      if (activeWriter === writer) activeWriter = null;
      throw new Error('No supported video/audio tracks found for WebM conversion.');
    }

    activeConversion = conversion;
    conversion.onProgress = (progress) => {
      self.postMessage({ type: 'PROGRESS', id, progress });
    };

    try {
      await conversion.execute();
      const { file: outFile, filename } = await writer.finalize();
      const verified = await validateOutputMedia(outFile, {
        maxOutputBytes: VIDEO_LIMITS.maxOutputBytes,
        maxDurationSec: VIDEO_LIMITS.maxDurationSec,
        maxPackets: VIDEO_LIMITS.maxInspectionPackets,
      });
      activeSessionFiles.delete(filename);
      self.postMessage({
        type: 'RESULT',
        id,
        file: outFile,
        outputSize: outFile.size,
        tempFilename: filename,
        mimeType: 'video/webm',
        ...verified,
      });
    } catch (err) {
      await writer.cleanup();
      throw err;
    } finally {
      releaseWorkerLock();
      if (activeConversion === conversion) activeConversion = null;
      if (activeWriter === writer) activeWriter = null;
    }
    return;
  }

  const target = new BufferTarget();
  const output = new Output({ format: new WebMOutputFormat(), target });

  const conversion = await Conversion.init({
    input,
    output,
    video: {
      codec,
      bitrate,
      width: Math.min(maxWidth, VIDEO_LIMITS.maxDimensionPx),
      fit: 'contain',
    },
    audio: caps.opus ? { codec: 'opus', bitrate: audioBitrate } : { discard: true },
  });

  if (!conversion.isValid) {
    throw new Error('No supported video/audio tracks found for WebM conversion.');
  }

  activeConversion = conversion;
  conversion.onProgress = (progress) => {
    self.postMessage({ type: 'PROGRESS', id, progress });
  };

  try {
    await conversion.execute();
  } finally {
    if (activeConversion === conversion) activeConversion = null;
  }

  const bytes = new Uint8Array(target.buffer);
  const verified = await validateOutputMedia(bytes, {
    maxOutputBytes: VIDEO_LIMITS.inMemoryMaxBytes,
    maxDurationSec: VIDEO_LIMITS.maxDurationSec,
    maxPackets: VIDEO_LIMITS.maxInspectionPackets,
  });

  self.postMessage(
    {
      type: 'RESULT',
      id,
      bytes,
      outputSize: bytes.byteLength,
      mimeType: 'video/webm',
      ...verified,
    },
    [bytes.buffer]
  );
}

async function handleAudioCompression(id, file, options = {}) {
  validateMediaInputFile(file, 'audio');
  const {
    format = 'opus-webm',
    bitrate = 64_000,
    sampleRate = 48_000,
    numberOfChannels = 2,
  } = options;

  const caps = await detectCapabilities();
  if (format !== 'wav' && (!caps.webCodecs || !caps.opus)) {
    throw new Error('Browser does not support native Opus WebCodecs encoding.');
  }

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const duration = await resolveBoundedDuration(input, {
    maxDurationSec: AUDIO_LIMITS.maxDurationSec,
    maxPackets: AUDIO_LIMITS.maxInspectionPackets,
  });
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Malformed or empty audio container.');
  }
  if (duration > AUDIO_LIMITS.maxDurationSec) {
    throw new Error(`Audio duration exceeds ${AUDIO_LIMITS.maxDurationSec}s limit.`);
  }

  const target = new BufferTarget();
  const outputFormat =
    format === 'wav'
      ? new WavOutputFormat()
      : format === 'opus-ogg'
        ? new OggOutputFormat()
        : new WebMOutputFormat();

  const output = new Output({ format: outputFormat, target });
  const audioConfig =
    format === 'wav'
      ? { codec: 'pcm-s16', sampleRate, numberOfChannels }
      : { codec: 'opus', bitrate, sampleRate, numberOfChannels };

  const conversion = await Conversion.init({
    input,
    output,
    video: { discard: true },
    audio: audioConfig,
  });

  if (!conversion.isValid) {
    throw new Error('No supported audio track found for conversion.');
  }

  activeConversion = conversion;
  conversion.onProgress = (progress) => {
    self.postMessage({ type: 'PROGRESS', id, progress });
  };

  try {
    await conversion.execute();
  } finally {
    if (activeConversion === conversion) activeConversion = null;
  }

  const bytes = new Uint8Array(target.buffer);
  const verified = await validateOutputMedia(bytes, {
    maxOutputBytes: AUDIO_LIMITS.maxOutputBytes,
    maxDurationSec: AUDIO_LIMITS.maxDurationSec,
    maxPackets: AUDIO_LIMITS.maxInspectionPackets,
  });

  self.postMessage(
    {
      type: 'RESULT',
      id,
      bytes,
      outputSize: bytes.byteLength,
      mimeType:
        format === 'wav'
          ? 'audio/wav'
          : format === 'opus-ogg'
            ? 'audio/ogg'
            : 'audio/webm',
      ...verified,
    },
    [bytes.buffer]
  );
}

self.addEventListener('message', async (event) => {
  const { type, id, file, options, tempFilename } = event.data || {};
  try {
    if (type === 'DETECT_CAPABILITIES') {
      const capabilities = await detectCapabilities();
      self.postMessage({ type: 'CAPABILITIES', id, capabilities });
    } else if (type === 'COMPRESS_VIDEO') {
      await handleVideoCompression(id, file, options);
    } else if (type === 'COMPRESS_AUDIO') {
      await handleAudioCompression(id, file, options);
    } else if (type === 'CANCEL') {
      if (activeConversion) {
        await activeConversion.cancel().catch(() => {});
        activeConversion = null;
      }
      if (activeWriter) {
        await activeWriter.cleanup().catch(() => {});
        activeWriter = null;
      }
    } else if (type === 'CLEANUP_TEMP' && tempFilename) {
      await deleteOpfsTempFile(tempFilename);
      self.postMessage({ type: 'CLEANED', id });
    }
  } catch (err) {
    self.postMessage({
      type: 'ERROR',
      id,
      message: err?.message || 'Native media processing failed.',
    });
  }
});
