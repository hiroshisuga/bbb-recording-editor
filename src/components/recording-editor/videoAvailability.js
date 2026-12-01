import { normalizeRanges } from './model';

// End timestamps use the raw container clock, just like VideoPreview. Never
// infer a media end from buffered ranges or BBB's sharing stop event.
export function videoDataEnd(clip) {
  const end = Number.isFinite(clip.video_end_pts) ? clip.video_end_pts
    : Number.isFinite(clip.file_duration_ms) ? clip.file_duration_ms / 1000 : null;
  const origin = Math.max(0, Number(clip.start_pts) || 0);
  if (end === null || end < origin) return null;
  return Math.min(clip.end_ms, clip.start_ms + Math.round((end - origin) * 1000));
}

export function screenVideoGaps(assets) {
  return assets.filter(asset => asset.kind === 'deskshare' && asset.has_video && !asset.error).flatMap(asset => {
    const end = videoDataEnd(asset);
    return end !== null && end < asset.end_ms ? [{ start_ms: end, end_ms: asset.end_ms }] : [];
  });
}

export function retainedScreenVideoGaps(assets, ranges, duration) {
  const gaps = screenVideoGaps(assets);
  return normalizeRanges(gaps.flatMap(gap => ranges.map(range => ({
    start_ms: Math.max(gap.start_ms, range.start_ms), end_ms: Math.min(gap.end_ms, range.end_ms),
  }))), duration);
}

// The content band describes the chosen output source. Mark its unavailable
// tail too, without changing the recorded switch events or source overrides.
export function markMissingScreenVideo(segments, assets) {
  const screens = assets.filter(asset => asset.kind === 'deskshare' && asset.has_video && !asset.error);
  return segments.flatMap(segment => {
    if (segment.source !== 'screen') return [segment];
    const points = [...new Set([segment.start_ms, segment.end_ms,
      ...screens.flatMap(asset => [asset.start_ms, asset.end_ms, videoDataEnd(asset)])
        .filter(time => time !== null && time > segment.start_ms && time < segment.end_ms)])].sort((a, b) => a - b);
    return points.slice(0, -1).map((start_ms, index) => {
      const screen = screens.find(asset => asset.start_ms <= start_ms && start_ms < asset.end_ms);
      const end = screen ? videoDataEnd(screen) : null;
      const missing = end !== null && start_ms >= end;
      return { ...segment, start_ms, end_ms: points[index + 1], missing_video: missing,
        available: missing ? false : segment.available };
    });
  });
}
