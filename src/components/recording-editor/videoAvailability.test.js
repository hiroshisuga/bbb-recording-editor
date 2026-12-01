import { videoDataEnd, retainedScreenVideoGaps, markMissingScreenVideo } from './videoAvailability';
import { recordingClock } from './recordingClock';

const screen = { id: 'screen', kind: 'deskshare', has_video: true, start_ms: 90394, end_ms: 5659964,
  start_pts: 0, file_duration_ms: 1789890 };

test('maps the reported WebM EOF onto the meeting clock without shortening the sharing interval', () => {
  expect(videoDataEnd(screen)).toBe(1880284);
  expect(screen.end_ms).toBe(5659964);
  expect(videoDataEnd({ ...screen, start_pts: 600, file_duration_ms: 2389890 })).toBe(1880284);
  expect(videoDataEnd({ ...screen, file_duration_ms: 9000000 })).toBe(screen.end_ms);
});

test('prefers the video stream end over a longer audio/container duration and does not guess unknown ends', () => {
  expect(videoDataEnd({ ...screen, file_duration_ms: 6000000, video_end_pts: 1789.89 })).toBe(1880284);
  expect(videoDataEnd({ ...screen, file_duration_ms: undefined })).toBeNull();
  expect(videoDataEnd({ ...screen, file_duration_ms: Infinity })).toBeNull();
  expect(videoDataEnd({ ...screen, start_pts: 600, file_duration_ms: 500000 })).toBeNull();
  expect(videoDataEnd({ ...screen, video_end_pts: 0 })).toBe(screen.start_ms);
});

test('warns only for retained intersections and merges overlaps without bridging excluded gaps', () => {
  const assets = [screen, { ...screen, id: 'same-gap' }];
  const ranges = [{ start_ms: 1800000, end_ms: 2000000 }, { start_ms: 3000000, end_ms: 4000000 }];
  expect(retainedScreenVideoGaps(assets, ranges, screen.end_ms)).toEqual([
    { start_ms: 1880284, end_ms: 2000000 }, { start_ms: 3000000, end_ms: 4000000 },
  ]);
  expect(retainedScreenVideoGaps(assets, [{ start_ms: 0, end_ms: 1880284 }], screen.end_ms)).toEqual([]);
  expect(retainedScreenVideoGaps([{ ...screen, error: 'missing' }], ranges, screen.end_ms)).toEqual([]);
});

test('includes the extra recording time contributed by a selected cut chime', () => {
  const asset = { ...screen, start_ms: 0, end_ms: 10000, file_duration_ms: 1000 };
  const records = [{ start_ms: 0, end_ms: 1000 }, { start_ms: 3000, end_ms: 4000 }];
  const clock = recordingClock(records, [{ start_ms: 1000, end_ms: 3000 }], 10000);
  expect(retainedScreenVideoGaps([asset], clock.ranges, 10000)).toEqual([
    { start_ms: 1000, end_ms: 1125 }, { start_ms: 2875, end_ms: 4000 },
  ]);
});

test('marks the chosen screen source after EOF while retaining slide overrides and original events', () => {
  const segments = [{ start_ms: 0, end_ms: screen.end_ms, source: 'screen', available: true }];
  const marked = markMissingScreenVideo(segments, [screen]);
  expect(marked.find(s => s.start_ms === 1880284)).toEqual(expect.objectContaining({ available: false, missing_video: true }));
  expect(marked.find(s => s.start_ms === 90394)).toEqual(expect.objectContaining({ available: true, missing_video: false }));
  expect(segments).toEqual([{ start_ms: 0, end_ms: screen.end_ms, source: 'screen', available: true }]);
  const slide = { start_ms: 2000000, end_ms: 3000000, source: 'slides', available: true };
  expect(markMissingScreenVideo([slide], [screen])).toEqual([slide]);
});
