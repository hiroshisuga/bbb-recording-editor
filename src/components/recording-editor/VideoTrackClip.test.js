import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import VideoTrackClip from './VideoTrackClip';
import { EditorLanguageProvider } from './i18n';

let root, container;
const asset = { id: 'screen', kind: 'deskshare', has_video: true, start_ms: 1000, end_ms: 11000,
  start_pts: 0, video_end_pts: 3, relative: 'deskshare/screen.webm' };
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('the purple clip stops at EOF and the missing tail is labelled, timed, and seekable', async () => {
  const seek = jest.fn();
  await act(async () => root.render(<EditorLanguageProvider><VideoTrackClip asset={asset} duration={20000} seek={seek} /></EditorLanguageProvider>));
  const clips = container.querySelectorAll('button');
  expect(clips).toHaveLength(2);
  expect(clips[0].style.left).toBe('5%'); expect(clips[0].style.width).toBe('15%');
  expect(clips[1].style.left).toBe('20%'); expect(clips[1].style.width).toBe('35%');
  expect(clips[1].textContent).toBe('No video data');
  expect(clips[1].getAttribute('aria-label')).toContain('00:00:04.000 – 00:00:11.000');
  expect(clips[1].className).toContain('re-clip-no-video');
  await act(async () => Simulate.click(clips[1]));
  expect(seek).toHaveBeenCalledWith(4000);
});

test('unknown lengths remain unsplit and video data outside the sharing interval is not drawn', async () => {
  for (const end of [undefined, 20]) {
    await act(async () => root.render(<EditorLanguageProvider><VideoTrackClip asset={{ ...asset, video_end_pts: end }} duration={20000} seek={() => {}} /></EditorLanguageProvider>));
    expect(container.querySelectorAll('button')).toHaveLength(1);
    expect(container.querySelector('.re-clip-no-video')).toBeNull();
  }
});
