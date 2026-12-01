export const VIDEO_LIMITS = {
  maxFileSizeBytes: 524_288_000, // 500 MiB
  maxOutputBytes: 524_288_000, // 500 MiB
  inMemoryMaxBytes: 104_857_600, // 100 MiB fallback when OPFS is unavailable
  largeFileNoticeBytes: 104_857_600, // 100 MiB
  maxDurationSec: 600,
  maxDimensionPx: 1920,
  maxInspectionPackets: 120_000,
};

export const AUDIO_LIMITS = {
  maxFileSizeBytes: 104_857_600, // 100 MiB
  maxOutputBytes: 104_857_600, // 100 MiB
  maxDurationSec: 300,
  maxInspectionPackets: 18_000,
};

export function validateMediaInputFile(
  file,
  kind = 'video',
  { opfsAvailable = true } = {}
) {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    throw new Error('Selected media file is empty or invalid.');
  }

  if (kind === 'audio') {
    if (file.size > AUDIO_LIMITS.maxFileSizeBytes) {
      throw new Error('Audio file exceeds the 100 MiB limit.');
    }
    return;
  }

  if (file.size > VIDEO_LIMITS.maxFileSizeBytes) {
    throw new Error('Video file exceeds the 500 MiB limit.');
  }

  if (!opfsAvailable && file.size > VIDEO_LIMITS.inMemoryMaxBytes) {
    throw new Error(
      'Videos larger than 100 MiB require Origin Private File System (OPFS) temporary storage, which is unavailable in this browser context.'
    );
  }
}

export function validateMediaDuration(durationSec, kind = 'video') {
  const maxDurationSec =
    kind === 'audio' ? AUDIO_LIMITS.maxDurationSec : VIDEO_LIMITS.maxDurationSec;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(
      kind === 'audio'
        ? 'Malformed or empty audio container.'
        : 'Malformed or empty media container.'
    );
  }
  if (durationSec > maxDurationSec) {
    throw new Error(
      `${kind === 'audio' ? 'Audio' : 'Media'} duration exceeds ${maxDurationSec}s limit.`
    );
  }
}
