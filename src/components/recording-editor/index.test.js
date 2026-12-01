import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, Simulate } from 'react-dom/test-utils';
import RecordingEditor from './index';
import { LANGUAGE_KEY } from './i18n';
import useAudioPreview from './useAudioPreview';
import VideoPreview from './VideoPreview';
import { PREFERENCES_KEY, readPreferences } from './preferences';

jest.mock('./SlidePreview', () => () => <div>slide preview</div>);
jest.mock('./VideoPreview', () => jest.fn(() => <div>video preview</div>));
jest.mock('./useAudioPreview', () => jest.fn());
jest.mock('components/external-video-player', () => () => <div>external preview</div>);

const id = `${'a'.repeat(40)}-1700000000000`;
const manifest = {
  id, name: '編集テスト', revision: 'revision-one', duration_ms: 60000,
  record_ranges: [{ start_ms: 1000, end_ms: 59000 }], beep_ranges: [], record_ranges_persisted: true,
  events: [], assets: [], slides: [], warnings: [], published_url: '/playback/test',
  rebuild: { available: true, status: 'not_requested' },
  reset: { available: true },
};
let container;
let root;
let calls;
const originalFetch = global.fetch;
const button = text => [...container.querySelectorAll('button'), ...document.querySelectorAll('.re-chime-settings-popover button')].find(b => b.textContent === text);
async function click(text) { await act(async () => { Simulate.click(button(text)); }); }
async function openStatus() { if (!container.querySelector('.re-state-dialog')) await act(async () => Simulate.click(container.querySelector('.re-status-toggle'))); }
async function closeStatus() { await act(async () => Simulate.click(container.querySelector('.re-state-dialog .re-dialog-heading button'))); }
async function openReset() { await openStatus(); await click('初期状態に戻す…'); }
async function openChimeSettings() {
  if (!document.querySelector('.re-chime-settings-popover')) await act(async () => Simulate.click(container.querySelector('.re-chime-settings-toggle')));
}
async function chimeAction(text) { await openChimeSettings(); await click(text); }

async function time(label, text) {
  const input = container.querySelector(`input[aria-label="${label}"]`);
  await act(async () => { Simulate.change(input, { target: { value: text } }); });
  await act(async () => { Simulate.blur(input); });
}
async function selectRange() {
  const [start, end] = container.querySelectorAll('.re-selection input');
  await time(end.getAttribute('aria-label'), '00:00:03.000');
  await time(start.getAttribute('aria-label'), '00:00:01.000');
}
async function language(value) {
  await act(async () => { Simulate.change(container.querySelector('.re-language select'), { target: { value } }); });
}
async function volume(value) {
  await act(async () => Simulate.change(container.querySelector('.re-volume input'), { target: { value: String(value) } }));
}
async function timelineClick(target, clientX, { shiftKey = true, clickShiftKey = shiftKey, button = 0 } = {}) {
  await act(async () => {
    ['pointerdown', 'pointerup', 'click'].forEach(type => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button,
        detail: 1, shiftKey: type === 'click' ? clickShiftKey : shiftKey });
      Object.assign(event, { pointerId: 1 });
      target.dispatchEvent(event);
    });
  });
}

beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.spyOn(navigator, 'language', 'get').mockReturnValue('ja-JP');
  localStorage.removeItem(LANGUAGE_KEY);
  localStorage.removeItem(PREFERENCES_KEY);
  calls = [];
  global.fetch = jest.fn(async (url, options) => {
    const payload = options?.body ? JSON.parse(options.body) : null;
    calls.push({ url, payload, headers: options?.headers });
    let result;
    if (url.endsWith('/recordings')) result = [{ id, name: manifest.name, date: '2026-10-10T08:00:00Z', duration_ms: 60000,
      recorded_duration_ms: 58000, recording_status: 'marked', publication_status: 'unpublished', raw_available: true, warnings: [] }];
    else if (url.endsWith('/preview')) result = { status: 'done', result: { audio_url: '/demo.webm', peaks: [0.1, 0.5] } };
    else if (url.endsWith('/draft')) result = payload;
    else if (url.endsWith('/rebuild')) result = { status: 'done', result: { available: true, status: 'requested' } };
    else if (url.endsWith('/save')) result = { status: 'done', result: { xml_backup: '/backup/events.xml' } };
    else if (url.endsWith('/reset')) result = { status: 'done', result: { archive: '/history/reset' } };
    else result = manifest;
    return { ok: true, json: async () => result };
  });
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<RecordingEditor />); });
  await act(async () => { Simulate.click(container.querySelector('.re-meeting')); });
});

afterEach(async () => { await act(async () => root.unmount()); container.remove(); localStorage.removeItem(LANGUAGE_KEY); localStorage.removeItem(PREFERENCES_KEY); jest.restoreAllMocks(); global.fetch = originalFetch; });

test('published recording link is shown only when the manifest has a public playback URL', async () => {
  const link = container.querySelector('.re-title a');
  expect(link.getAttribute('href')).toBe('/playback/test');
  expect(link.target).toBe('_blank');
  const fetch = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, published_url: null }) }
    : fetch(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-title a')).toBeNull();
  await language('en');
  expect(container.textContent).not.toContain('Published recording');
  global.fetch.mockImplementation(fetch);
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-title a').textContent).toBe('Published recording ↗');
});

test('editor heading uses the recording title, keeps the room name separate and reports title-only restore failures', async () => {
  const fetch = global.fetch.getMockImplementation();
  const title = '講義 <A> & Part 1';
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, name: title, recording_title: title, meeting_name: '会議室',
      rebuild: { available: true, status: 'completed', title_restore: 'failed' } }) } : fetch(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-title h1').textContent).toBe(title);
  expect(container.querySelector('.re-title-room').textContent).toBe('会議室: 会議室');
  expect(container.querySelector('.re-title h1').innerHTML).toContain('&lt;A&gt;');
  expect(container.querySelector('.re-state-dialog')).toBeNull();
  await openStatus();
  expect(container.textContent).toContain('録画タイトルの復元を確認できませんでした');
  await closeStatus();
  await click('録画を再構築…');
  expect(container.querySelector('.re-rebuild-review').textContent).toContain(title);
  expect(container.querySelector('.re-rebuild-review').textContent).toContain('公開前に復元');
  await language('en');
  expect(container.querySelector('.re-title-room').textContent).toBe('Room: 会議室');
  await click('Close'); await openStatus();
  expect(container.textContent).toContain('Recording title restoration could not be verified');
});

test('reused previews are explicitly identified in both languages', async () => {
  const fetch = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith('/preview')
    ? { ok: true, json: async () => ({ status: 'done', result: { audio_url: '/demo.webm', peaks: [], cache_reused: true } }) }
    : fetch(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-toast-message').textContent).toBe('保存済みのプレビュー音声と波形を再利用しました。');
  await language('en');
  expect(container.querySelector('.re-toast-message').textContent).toBe('Reused the saved preview audio and waveforms.');
});

const cutRanges = [{ start_ms: 1000, end_ms: 10000 }, { start_ms: 20000, end_ms: 30000 }, { start_ms: 40000, end_ms: 59000 }];
const cutOne = { start_ms: 10000, end_ms: 20000 }, cutTwo = { start_ms: 30000, end_ms: 40000 };
async function openCuts(extra = {}) {
  const fetch = global.fetch.getMockImplementation();
  let saved = { ...manifest, record_ranges: cutRanges, original_record_ranges: cutRanges, cut_chime_gaps: [], ...extra };
  global.fetch.mockImplementation(async (url, options) => {
    if (url.endsWith(`/${id}`)) return { ok: true, json: async () => saved };
    if (url.endsWith('/save')) saved = { ...saved, ...JSON.parse(options.body) };
    return fetch(url, options);
  });
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
}
const cutHandle = (index, edge) => container.querySelectorAll('.record_ranges .re-bar')[index].querySelector(`.re-handle.${edge}`);
const cues = () => [...container.querySelectorAll('.re-chime-cue')];
const cueTimes = () => cues().map(node => node.getAttribute('aria-label').split('\n')[1]);
async function cutMenu(index, edge) {
  await act(async () => Simulate.contextMenu(cutHandle(index, edge), { clientX: 300, clientY: 300 }));
}
async function menuAction() { await act(async () => Simulate.click(document.querySelector('.re-chime-menu button'))); }

test('chime sound applies globally, supports audition, undo, drafts and raw saves', async () => {
  await openCuts({ cut_chime_gaps: [cutOne, cutTwo] });
  await openChimeSettings();
  const select = () => document.querySelector('.re-chime-tools select');
  expect(select().value).toBe('a');
  expect([...select().options].map(option => option.value)).toEqual(['tape', 'a', 'c']);
  const choose = async value => { await openChimeSettings(); await act(async () => Simulate.change(select(), { target: { value } })); };
  await choose('c');
  expect(container.querySelector('.re-chime-sample').src).toContain('sound=c');
  expect(cues()).toHaveLength(2);
  expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  await click('↶ 元に戻す'); expect(select().value).toBe('a');
  await click('↷ やり直す'); expect(select().value).toBe('c');
  await click('下書きを保存');
  expect(calls.find(call => call.url.endsWith('/draft')).payload.cut_chime_sound).toBe('c');
  await choose('tape');
  await click('rawデータへ保存…'); await click('バックアップを作成して保存');
  expect(calls.find(call => call.url.endsWith('/save')).payload.cut_chime_sound).toBe('tape');
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await openChimeSettings();
  expect(select().value).toBe('tape');
  expect(container.querySelector('.re-chime-sample').src).toContain('sound=tape');
  await language('en');
  expect(select().getAttribute('aria-label')).toBe('Sound (all cuts)');
  expect([...select().options].map(option => option.textContent)).toContain('Fast-forward voice');
});

test('timeline cut chimes warn on additions and persist only selected gaps through save and reopening', async () => {
  await openCuts();
  expect(cues()).toHaveLength(0);
  expect(container.querySelector('.re-chime-sample').src).toContain('/api/cut-chime.wav');
  expect(container.querySelector('.re-chime-track')).toBeNull();
  expect(container.querySelector('.record_ranges .re-chime-settings-toggle')).not.toBeNull();
  await chimeAction('すべての切れ目にチャイム');
  expect(container.querySelector('[role="alertdialog"]').textContent).toContain('映像・スライド・チャット');
  await click('キャンセル'); expect(cues()).toHaveLength(0);
  expect(button('rawデータへ保存…').disabled).toBe(true);
  await cutMenu(1, 'right'); await menuAction();
  expect(cues()).toHaveLength(0);
  await click('確認して有効にする');
  expect(cueTimes()).toEqual(['00:00:30.000 → 00:00:40.000']);
  expect(cues()[0].getAttribute('aria-pressed')).toBe('true');
  await click('↶ 元に戻す'); expect(cues()).toHaveLength(0);
  await click('↷ やり直す'); expect(cues()).toHaveLength(1);
  await click('下書きを保存');
  expect(calls.find(c => c.url.endsWith('/draft')).payload.cut_chime_gaps).toEqual([cutTwo]);
  await chimeAction('すべての切れ目にチャイム'); await click('確認して有効にする');
  expect(cues()).toHaveLength(2);
  await cutMenu(2, 'left'); await menuAction();
  expect(cueTimes()).toEqual(['00:00:10.000 → 00:00:20.000']);
  await click('rawデータへ保存…');
  expect(container.querySelector('.re-review').textContent).toContain('最大0.25秒');
  await click('バックアップを作成して保存');
  expect(calls.find(c => c.url.endsWith('/save')).payload.cut_chime_gaps).toEqual([cutOne]);
  expect(calls.find(c => c.url.endsWith('/save')).payload.record_ranges).toEqual(cutRanges);
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(cues()).toHaveLength(1);
  await language('en'); await chimeAction('Remove all chimes');
  expect(cues()).toHaveLength(0);
  expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  await click('Save draft');
  const latest = calls.filter(c => c.url.endsWith('/draft')).pop().payload;
  expect(latest.cut_chime_gaps).toEqual([]); expect(latest.cut_chime).toBe(false);
  expect(latest.record_ranges).toEqual(cutRanges);
});

test('confirm-once preference covers individual and bulk additions, survives reopening and can be restored without changing edits', async () => {
  await openCuts();
  await cutMenu(0, 'right'); await menuAction(); await click('キャンセル');
  expect(readPreferences().skipChimeConfirm).toBe(false);
  await cutMenu(0, 'right'); await menuAction();
  await act(async () => Simulate.cancel(container.querySelector('[role="alertdialog"]')));
  expect(readPreferences().skipChimeConfirm).toBe(false);
  await cutMenu(0, 'right'); await menuAction(); await click('追加して今後確認しない');
  expect(cues()).toHaveLength(1); expect(readPreferences().skipChimeConfirm).toBe(true);
  await act(async () => Simulate.click(cues()[0]));
  await cutMenu(1, 'left'); await menuAction();
  expect(cues()).toHaveLength(1); expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  await chimeAction('すべての切れ目にチャイム');
  expect(cues()).toHaveLength(2); expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  await click('rawデータへ保存…');
  expect(container.querySelector('.re-review').textContent).toContain('両端を最大0.125秒ずつ');
  await click('バックアップを作成して保存');
  expect(button('rawデータへ保存…').disabled).toBe(true);
  await act(async () => root.unmount()); root = createRoot(container);
  await act(async () => root.render(<RecordingEditor />));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(cues()).toHaveLength(2); await openChimeSettings(); expect(button('確認を再表示')).toBeDefined();
  await chimeAction('確認を再表示');
  expect(readPreferences().skipChimeConfirm).toBe(false);
  expect(cues()).toHaveLength(2); expect(button('rawデータへ保存…').disabled).toBe(true);
  await chimeAction('チャイムを全消去'); await chimeAction('すべての切れ目にチャイム');
  expect(cues()).toHaveLength(0); expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
  await click('キャンセル');
});

test('normal confirmation keeps future warnings and blocked preference storage only suppresses within the current page', async () => {
  await openCuts();
  await cutMenu(0, 'right'); await menuAction(); await click('確認して有効にする');
  expect(readPreferences().skipChimeConfirm).toBe(false);
  await cutMenu(1, 'right'); await menuAction();
  expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage disabled'); });
  await click('追加して今後確認しない');
  await openChimeSettings(); expect(button('確認を再表示')).toBeDefined();
  await chimeAction('チャイムを全消去'); await chimeAction('すべての切れ目にチャイム');
  expect(cues()).toHaveLength(2); expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  await act(async () => root.unmount()); root = createRoot(container);
  await act(async () => root.render(<RecordingEditor />));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await chimeAction('すべての切れ目にチャイム');
  expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
  expect(cues()).toHaveLength(0);
});

test('both handles edit one cut; either end mark or link removes it without seeking or changing the selection', async () => {
  await openCuts(); await selectRange();
  const audio = container.querySelector('audio'); audio.currentTime = 25;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  const selection = () => [...container.querySelectorAll('.re-selection input')].map(e => e.value);
  const before = selection();
  await cutMenu(0, 'right'); await menuAction(); await click('確認して有効にする');
  expect(cutHandle(0, 'right').classList.contains('re-handle--chime')).toBe(true);
  expect(cutHandle(1, 'left').classList.contains('re-handle--chime')).toBe(true);
  await cutMenu(1, 'left');
  expect(document.querySelector('.re-chime-menu button').textContent).toBe('この切れ目のチャイムを削除');
  await act(async () => Simulate.keyDown(document.querySelector('.re-chime-menu button'), { key: 'Escape' }));
  for (let iteration = 0; iteration < 3; iteration += 1) {
    await act(async () => Simulate.click(cues()[0]));
    expect(cues()).toHaveLength(0);
    expect(selection()).toEqual(before); expect(audio.currentTime).toBe(25);
    await click('↶ 元に戻す'); expect(cues()).toHaveLength(1);
  }
  await click('下書きを保存');
  expect(calls.find(c => c.url.endsWith('/draft')).payload.record_ranges).toEqual(cutRanges);
});

test('context-click including macOS Control-click never installs handle drag listeners; outer boundaries explain the disabled action', async () => {
  await openCuts();
  for (const values of [{ button: 2 }, { button: 0, ctrlKey: true }]) {
    await act(async () => {
      Simulate.pointerDown(cutHandle(0, 'right'), { ...values, clientX: 100, pointerId: 1 });
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 500 }));
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 500 }));
    });
    expect(button('rawデータへ保存…').disabled).toBe(true);
    expect(container.querySelector('[aria-label="選択開始"]').value).toBe('');
  }
  await cutMenu(0, 'left');
  expect(document.querySelector('.re-chime-menu button').disabled).toBe(true);
  expect(document.querySelector('.re-chime-menu').textContent).toContain('冒頭・末尾');
  await act(async () => document.dispatchEvent(new Event('scroll')));
  expect(document.querySelector('.re-chime-menu')).toBeNull();
  await cutMenu(2, 'right'); expect(document.querySelector('.re-chime-menu button').disabled).toBe(true);
  await act(async () => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(document.querySelector('.re-chime-menu')).toBeNull();
  await act(async () => Simulate.keyDown(cutHandle(0, 'right'), { key: 'F10', shiftKey: true }));
  expect(document.querySelector('.re-chime-menu button').disabled).toBe(false);
  await menuAction(); await click('キャンセル');
  expect(cues()).toHaveLength(0);
  expect(button('rawデータへ保存…').disabled).toBe(true);
});

test('opening and reopening begin unselected and allow entering the start time first', async () => {
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('');
  expect(button('ピー音を追加').disabled).toBe(true);
  expect(button('録画に残す').disabled).toBe(true);
  expect(button('録画から除外').disabled).toBe(true);
  await time('選択開始', '00:00:06.500');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('');
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(button('ピー音を追加').disabled).toBe(true);
  await time('選択終了', '00:00:09.500');
  expect(container.querySelector('.re-selection-overlay')).not.toBeNull();
  expect(button('ピー音を追加').disabled).toBe(false);
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('');
  expect(button('ピー音を追加').disabled).toBe(true);
  expect(button('rawデータへ保存…').disabled).toBe(true);
});

test('shift-click selects from the playhead to the beginning before excluding the selection', async () => {
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: 100, width: 600 });
  const audio = container.querySelector('audio');
  audio.currentTime = 15;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  await timelineClick(container.querySelector('.re-wave'), 100);
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:00.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:15.000');
  expect(audio.currentTime).toBe(15);
  expect(button('↶ 元に戻す').disabled).toBe(true);
  expect(button('rawデータへ保存…').disabled).toBe(true);
  await click('録画から除外');
  expect(container.querySelector('.record_ranges .re-bar').dataset.tooltip).toBe('00:00:15.000 – 00:00:59.000');
  expect(button('↶ 元に戻す').disabled).toBe(false);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('independent endpoints remain visible for end-only, equal and reversed selections and can be cleared', async () => {
  const start = () => container.querySelector('.re-selection-start_ms');
  const end = () => container.querySelector('.re-selection-end_ms');
  expect(start()).toBeNull(); expect(end()).toBeNull();
  await time('選択終了', '00:00:10.000');
  expect(start()).toBeNull(); expect(end()).not.toBeNull();
  expect(container.querySelector('.re-selection-status').textContent).toContain('開始点を設定');
  expect(button('録画に残す').disabled).toBe(true);
  const audio = container.querySelector('audio');
  audio.currentTime = 20;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  await click('現在位置を開始点に');
  expect(start().getAttribute('aria-label')).toContain('00:00:20.000');
  expect(end().getAttribute('aria-label')).toContain('00:00:10.000');
  expect(container.querySelector('.re-selection-status').textContent).toContain('開始が終了より後');
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(button('ピー音を追加').disabled).toBe(true);
  await click('現在位置を終了点に');
  expect(start()).not.toBeNull(); expect(end()).not.toBeNull();
  expect(container.querySelector('.re-selection-status').textContent).toContain('同じ時刻');
  await time('選択開始', '00:00:00.000');
  expect(start().style.left).toBe('0%');
  expect(button('録画に残す').disabled).toBe(false);
  await act(async () => Simulate.click(container.querySelector('[aria-label="選択開始を解除"]')));
  expect(start()).toBeNull(); expect(end()).not.toBeNull();
  expect(button('録画に残す').disabled).toBe(true);
  await time('選択終了', '');
  expect(start()).toBeNull(); expect(end()).toBeNull();
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('shift-click on a ribbon selects forward while playback continues without seeking', async () => {
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: 100, width: 600 });
  const audio = container.querySelector('audio');
  Object.defineProperties(audio, { paused: { value: false }, ended: { value: false } });
  audio.currentTime = 20.123;
  await act(async () => audio.dispatchEvent(new Event('play')));
  HTMLMediaElement.prototype.pause.mockClear();
  // Releasing Shift before the click must not activate the ribbon's own click.
  await timelineClick(container.querySelector('.re-bar span'), 555, { clickShiftKey: false });
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:20.123');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:45.500');
  expect(audio.currentTime).toBe(20.123);
  expect(audio.paused).toBe(false);
  expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
  expect(button('↶ 元に戻す').disabled).toBe(true);
  // Normal ribbon clicks still select that entire existing interval.
  await timelineClick(container.querySelector('.re-bar'), 200, { shiftKey: false });
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:01.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:59.000');
});

test('shift-click uses the zoomed and scrolled timeline coordinates before adding a keep interval', async () => {
  const fetch = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, record_ranges: [], record_ranges_persisted: false }) }
    : fetch(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await act(async () => Simulate.change(container.querySelector('.re-tools select'), { target: { value: '4' } }));
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: -900, width: 2400 });
  const audio = container.querySelector('audio');
  audio.currentTime = 5;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  await timelineClick(container.querySelector('.re-wave'), 500);
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:05.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:35.000');
  expect(audio.currentTime).toBe(5);
  expect(container.querySelector('.re-bar')).toBeNull();
  await click('録画に残す');
  expect(container.querySelector('.record_ranges .re-bar').dataset.tooltip).toBe('00:00:05.000 – 00:00:35.000');
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('shift-clicking the playhead leaves an empty selection', async () => {
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: 100, width: 600 });
  const audio = container.querySelector('audio');
  audio.currentTime = 15;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  await timelineClick(timeline, 250);
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(button('録画に残す').disabled).toBe(true);
  expect(button('録画から除外').disabled).toBe(true);
  expect(audio.currentTime).toBe(15);
});

test.each([
  ['現在位置を開始点に', 200, '現在位置を終了点に', 300],
  ['現在位置を終了点に', 300, '現在位置を開始点に', 200],
])('timeline clicks preserve the boundary set by %s until the other boundary is set', async (first, firstX, second, secondX) => {
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: 100, width: 600 });
  timeline.setPointerCapture = jest.fn();
  const wave = container.querySelector('.re-wave');
  const audio = container.querySelector('audio');
  await timelineClick(wave, firstX, { shiftKey: false });
  expect(audio.currentTime).toBe((firstX - 100) / 10);
  await click(first);
  const boundary = [...container.querySelectorAll('.re-selection input')].map(input => input.value);
  await timelineClick(wave, secondX, { shiftKey: false });
  expect(audio.currentTime).toBe((secondX - 100) / 10);
  expect([...container.querySelectorAll('.re-selection input')].map(input => input.value)).toEqual(boundary);
  await click(second);
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:10.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:20.000');
  expect(container.querySelector('.re-selection-overlay')).not.toBeNull();
  expect(button('rawデータへ保存…').disabled).toBe(true);
  await click('録画から除外');
  expect([...container.querySelectorAll('.record_ranges .re-bar')].map(bar => bar.dataset.tooltip)).toEqual(['00:00:01.000 – 00:00:10.000', '00:00:20.000 – 00:00:59.000']);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('ordinary clicks release a complete selection keeping its start while dragging replaces it', async () => {
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: 100, width: 600 });
  timeline.setPointerCapture = jest.fn();
  await time('選択開始', '00:00:10.000');
  await time('選択終了', '00:00:20.000');
  await timelineClick(container.querySelector('.re-wave'), 400, { shiftKey: false });
  expect(container.querySelector('audio').currentTime).toBe(30);
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:10.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('');
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(container.querySelector('.re-selection-start_ms')).not.toBeNull();
  expect(container.querySelector('.re-selection-end_ms')).toBeNull();
  expect(button('録画に残す').disabled).toBe(true);
  expect(button('ピー音を追加').disabled).toBe(true);
  expect(button('↶ 元に戻す').disabled).toBe(true);
  await click('現在位置を終了点に');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:30.000');
  expect(container.querySelector('.re-selection-overlay')).not.toBeNull();
  await act(async () => {
    [['pointerdown', 400], ['pointermove', 200], ['pointerup', 200]].forEach(([type, clientX]) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.assign(event, { pointerId: 2 });
      timeline.dispatchEvent(event);
    });
  });
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:10.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:30.000');
  expect(container.querySelector('audio').currentTime).toBe(10);
  expect(button('rawデータへ保存…').disabled).toBe(true);
});

test.each([
  [150, '', '00:00:20.000'], [200, '', '00:00:20.000'], [220, '', '00:00:20.000'],
  [250, '00:00:10.000', ''], [280, '00:00:10.000', ''], [300, '00:00:10.000', ''], [600, '00:00:10.000', ''],
])('background click at %s retains the opposite endpoint', async (clientX, start, end) => {
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: 100, width: 600 });
  timeline.setPointerCapture = jest.fn();
  await time('選択開始', '00:00:10.000'); await time('選択終了', '00:00:20.000');
  await timelineClick(container.querySelector('.re-wave'), clientX, { shiftKey: false });
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe(start);
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe(end);
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(container.querySelector('audio').currentTime).toBe((clientX - 100) / 10);
  expect(container.querySelectorAll('.record_ranges .re-bar')).toHaveLength(1);
  expect(calls.some(c => /\/(save|draft|reset)$/.test(c.url))).toBe(false);
  await click(start ? '現在位置を終了点に' : '現在位置を開始点に');
  expect(container.querySelector('.re-selection-overlay')).not.toBeNull();
});

test.each([[400, '', '00:00:40.000'], [600, '00:00:30.000', '']])('zoomed/scrolled clicks retain the opposite endpoint at %s', async (clientX, start, end) => {
  await act(async () => Simulate.change(container.querySelector('.re-tools select'), { target: { value: '4' } }));
  const timeline = container.querySelector('.re-timeline');
  timeline.getBoundingClientRect = () => ({ left: -900, width: 2400 });
  timeline.setPointerCapture = jest.fn();
  await time('選択開始', '00:00:30.000'); await time('選択終了', '00:00:40.000');
  await timelineClick(container.querySelector('.re-wave'), clientX, { shiftKey: false });
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe(start);
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe(end);
  expect(container.querySelector('audio').currentTime).toBe((clientX + 900) / 2400 * 60);
});

test('editing, undo/redo and draft send meeting-time ranges with revision', async () => {
  await time('選択開始', '00:00:06.500');
  await time('選択終了', '00:00:09.500');
  await click('ピー音を追加');
  expect(container.querySelector('.beep_ranges .re-bar').getAttribute('data-tooltip')).toContain('00:00:06.500 – 00:00:09.500');
  await click('↶ 元に戻す');
  expect(container.querySelector('.beep_ranges .re-bar')).toBeNull();
  await click('↷ やり直す');
  await click('下書きを保存');
  const draft = calls.find(c => c.url.endsWith('/draft'));
  expect(draft.payload).toMatchObject({ revision: 'revision-one', beep_ranges: [{ start_ms: 6500, end_ms: 9500 }] });
  expect(draft.headers['X-BBB-Editor']).toBe('1');
  expect(calls.some(c => c.url.endsWith('/save'))).toBe(false);
});

test('beep removal can split an interval, undo, delete an entire ribbon and save without changing keep ranges', async () => {
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, beep_ranges: [{ start_ms: 1000, end_ms: 3000 }] }) }
    : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(button('選択範囲のピー音を除去').disabled).toBe(true);
  await selectRange();
  await time('選択開始', '00:00:01.500');
  await time('選択終了', '00:00:02.500');
  await click('選択範囲のピー音を除去');
  const beepBars = () => container.querySelectorAll('.beep_ranges .re-bar');
  expect(beepBars()).toHaveLength(2);
  expect(beepBars()[0].getAttribute('data-tooltip')).toContain('00:00:01.000 – 00:00:01.500');
  expect(beepBars()[1].getAttribute('data-tooltip')).toContain('00:00:02.500 – 00:00:03.000');
  expect(button('選択範囲のピー音を除去').disabled).toBe(true);
  await click('↶ 元に戻す'); expect(beepBars()).toHaveLength(1);
  await click('↷ やり直す'); expect(beepBars()).toHaveLength(2);
  await click('下書きを保存');
  const draft = calls.filter(c => c.url.endsWith('/draft')).pop().payload;
  expect(draft.beep_ranges).toEqual([{ start_ms: 1000, end_ms: 1500 }, { start_ms: 2500, end_ms: 3000 }]);
  expect(draft.record_ranges).toEqual(manifest.record_ranges);
  await act(async () => Simulate.click(beepBars()[0]));
  await click('選択範囲のピー音を除去'); expect(beepBars()).toHaveLength(1);
  expect(container.querySelectorAll('.re-range-list')).toHaveLength(0);
  await act(async () => Simulate.contextMenu(beepBars()[0], { clientX: 200, clientY: 200 }));
  await act(async () => Simulate.click(document.querySelector('.re-beep-menu [role="menuitem"]')));
  expect(beepBars()).toHaveLength(0);
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:01.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:01.500');
  expect(container.querySelector('.re-transport input').value).toBe('00:00:00.000');
  expect(container.querySelectorAll('.record_ranges .re-bar')).toHaveLength(1);
  await click('rawデータへ保存…'); await click('バックアップを作成して保存');
  const saved = calls.find(c => c.url.endsWith('/save')).payload;
  expect(saved.beep_ranges).toEqual([]);
  expect(saved.record_ranges).toEqual(manifest.record_ranges);
  expect(saved.cut_chime_gaps).toEqual([]);
});

test('beep context menu preserves selection/playhead, cancels safely, and supports keyboard deletion', async () => {
  await selectRange(); await click('ピー音を追加');
  const bar = () => container.querySelector('.beep_ranges .re-bar');
  const selection = () => [...container.querySelectorAll('.re-selection input')].map(input => input.value);
  const before = selection(), timeBefore = container.querySelector('.re-transport input').value;
  await act(async () => Simulate.contextMenu(bar(), { clientX: 400, clientY: 200 }));
  const menu = () => document.querySelector('.re-beep-menu');
  expect(menu().textContent).toContain('ピー音を削除');
  expect(menu().contains(document.activeElement)).toBe(true);
  expect(selection()).toEqual(before);
  expect(container.querySelector('.re-transport input').value).toBe(timeBefore);
  await act(async () => Simulate.keyDown(menu(), { key: 'Escape' }));
  expect(menu()).toBeNull(); expect(bar()).not.toBeNull();
  expect(document.activeElement).toBe(bar());
  await act(async () => Simulate.keyDown(bar(), { key: 'F10', shiftKey: true }));
  await act(async () => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(menu()).toBeNull(); expect(bar()).not.toBeNull();
  await language('en');
  await act(async () => Simulate.keyDown(bar().querySelector('.re-handle'), { key: 'ContextMenu' }));
  expect(menu().querySelector('button').textContent).toBe('Delete beep');
  await act(async () => Simulate.click(menu().querySelector('button')));
  expect(menu()).toBeNull(); expect(bar()).toBeNull();
  expect(selection()).toEqual(before);
  await click('↶ Undo'); expect(bar()).not.toBeNull();
});

test('volume and mute affect preview playback without changing edits or saving raw data', async () => {
  const audio = container.querySelector('audio');
  expect(audio.volume).toBe(1);
  await volume(35);
  expect(audio.volume).toBeCloseTo(0.35);
  expect(container.querySelector('.re-volume output').textContent).toBe('35%');
  await click('ミュート');
  expect(audio.muted).toBe(true);
  expect(audio.volume).toBeCloseTo(0.35);
  expect(button('ミュート解除').getAttribute('aria-pressed')).toBe('true');
  await click('ミュート解除');
  expect(audio.muted).toBe(false);
  expect(audio.volume).toBeCloseTo(0.35);
  await volume(0);
  expect(audio.volume).toBe(0);
  await click('ミュート解除');
  expect(audio.volume).toBeCloseTo(0.35);
  await click('ミュート');
  await volume(60);
  expect(audio.muted).toBe(false);
  expect(audio.volume).toBeCloseTo(0.6);
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(button('↶ 元に戻す').disabled).toBe(true);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
  await language('en');
  expect(container.querySelector('input[aria-label="Volume"]').value).toBe('60');
  expect(button('Mute').getAttribute('aria-pressed')).toBe('false');
});

test('reopening media preserves volume and mute settings', async () => {
  await volume(25);
  await click('ミュート');
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('audio').volume).toBeCloseTo(0.25);
  expect(container.querySelector('audio').muted).toBe(true);
  expect(container.querySelector('.re-volume input').value).toBe('25');
});

test('external video ribbons show titles and sharing intervals with only interior update markers', async () => {
  const previousFetch = global.fetch;
  const events = [
    { type: 'SharePresentationEvent', time_ms: 0, presentation: 'Slides' },
    { type: 'GotoSlideEvent', time_ms: 500, page: 1 },
    { type: 'StartExternalVideoRecordEvent', time_ms: 1000, url: 'https://example.com/one', title: 'Recorded <title>' },
    { type: 'UpdateExternalVideoRecordEvent', time_ms: 1000, status: 'play' },
    { type: 'UpdateExternalVideoRecordEvent', time_ms: 2000, status: 'playbackRateChange', rate: '2', position: '20' },
    { type: 'UpdateExternalVideoRecordEvent', time_ms: 3000, status: 'pause', state: '0' },
    { type: 'UpdateExternalVideoRecordEvent', time_ms: 4000, status: 'seek', position: '45' },
    { type: 'UpdateExternalVideoRecordEvent', time_ms: 4500, status: 'play' },
    { type: 'UpdateExternalVideoRecordEvent', time_ms: 5000, status: 'pause' },
    { type: 'StopExternalVideoRecordEvent', time_ms: 5000 },
    { type: 'StartExternalVideoRecordEvent', time_ms: 30000, url: 'https://youtu.be/test-video' },
  ];
  global.fetch = jest.fn(async (url, options) => {
    if (url.endsWith('/external-video-title')) {
      expect(JSON.parse(options.body)).toEqual({ url: 'https://youtu.be/test-video' });
      return { ok: true, json: async () => ({ title: 'Fetched title' }) };
    }
    if (url.endsWith(`/recordings/${id}`)) return { ok: true, json: async () => ({ ...manifest, events }) };
    return previousFetch(url, options);
  });
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  const ribbons = container.querySelectorAll('.re-external-ribbon');
  expect([...ribbons].map(ribbon => ribbon.textContent)).toEqual(['Recorded <title>', 'Fetched title']);
  expect(ribbons[0].querySelector('title')).toBeNull();
  expect(parseFloat(ribbons[0].style.left)).toBeCloseTo(100 / 60);
  expect(parseFloat(ribbons[0].style.width)).toBeCloseTo(400 / 60);
  expect(ribbons[1].style.left).toBe('50%');
  expect(ribbons[1].style.width).toBe('50%');
  const markers = container.querySelectorAll('.re-external-marker');
  expect(markers).toHaveLength(4);
  expect(markers[0].dataset.tooltip).toContain('再生速度変更 · 2×');
  expect(markers[0].dataset.tooltip).toContain('動画内の位置 00:00:20.000');
  expect(markers[1].dataset.tooltip).toContain('一時停止');
  expect(markers[2].dataset.tooltip).toContain('シーク');
  expect(container.querySelectorAll('.re-slide-track .re-event-marker')).toHaveLength(1);
  await act(async () => Simulate.click(markers[2]));
  expect(container.querySelector('audio').currentTime).toBe(4);
  await act(async () => Simulate.click(ribbons[0]));
  expect(container.querySelector('audio').currentTime).toBe(1);
  await language('en');
  expect(markers[0].dataset.tooltip).toContain('Playback speed change');
  expect(container.querySelector('.re-external-track .re-track-label').textContent).toBe('External video');
  expect(button('Save to raw…').disabled).toBe(true);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('presentation ribbons group slides by deck with interior navigation and camera markers', async () => {
  const previousFetch = global.fetch;
  const events = [
    { type: 'SharePresentationEvent', time_ms: 1000, presentation: 'Deck <A>' },
    { type: 'GotoSlideEvent', time_ms: 1000, presentation: 'Deck <A>', page: 1 },
    { type: 'SharePresentationEvent', time_ms: 3000, presentation: 'Deck <A>' },
    { type: 'GotoSlideEvent', time_ms: 4000, presentation: 'Deck <A>', page: 2 },
    { type: 'ResizeAndMoveSlideEvent', time_ms: 5000 },
    { type: 'StartExternalVideoRecordEvent', time_ms: 6000, url: 'https://example.com/video.mp4', title: 'Video' },
    { type: 'StopExternalVideoRecordEvent', time_ms: 7000 },
    { type: 'GotoSlideEvent', time_ms: 8500, presentation: 'Deck <A>', page: 3 },
    { type: 'SharePresentationEvent', time_ms: 10000, presentation: 'Deck B' },
    { type: 'GotoSlideEvent', time_ms: 12000, presentation: 'Deck B', page: 2 },
    { type: 'SharePresentationEvent', time_ms: 20000, presentation: 'Deck <A>' },
    { type: 'GotoSlideEvent', time_ms: 22000, presentation: 'Deck <A>', page: 4 },
    { type: 'SharePresentationEvent', time_ms: 25000, presentation: 'Deck <A>', share: 'false' },
    { type: 'SharePresentationEvent', time_ms: 30000, presentation: 'Deck <A>' },
    { type: 'GotoSlideEvent', time_ms: 35000, presentation: 'Deck <A>', page: 5 },
  ].map(event => ({ ...event, presentation_filename: event.presentation === 'Deck <A>' ? '講義 <A>.pptx' : event.presentation === 'Deck B' ? 'Second.pdf' : undefined }));
  global.fetch = jest.fn(async (url, options) => url.endsWith(`/recordings/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, events }) } : previousFetch(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  const ribbons = container.querySelectorAll('.re-presentation-ribbon');
  expect([...ribbons].map(ribbon => ribbon.textContent)).toEqual(['講義 <A>.pptx', 'Second.pdf', '講義 <A>.pptx', '講義 <A>.pptx']);
  expect(ribbons[0].dataset.tooltip).toBe('講義 <A>.pptx\n00:00:01.000 – 00:00:10.000');
  expect(parseFloat(ribbons[0].style.width)).toBe(15);
  expect(ribbons[2].dataset.tooltip).toContain('00:00:20.000 – 00:00:25.000');
  expect(ribbons[3].style.left).toBe('50%');
  expect(ribbons[3].style.width).toBe('50%');
  expect(ribbons[0].querySelector('a')).toBeNull();
  const markers = container.querySelectorAll('.re-presentation-marker');
  expect(markers).toHaveLength(6);
  expect(markers[0].dataset.tooltip).toContain('スライド 2');
  expect(markers[1].dataset.tooltip).toContain('パン／ズーム');
  await act(async () => Simulate.click(markers[5]));
  expect(container.querySelector('audio').currentTime).toBe(35);
  await act(async () => Simulate.click(ribbons[2]));
  expect(container.querySelector('audio').currentTime).toBe(20);
  await language('en');
  expect(markers[1].dataset.tooltip).toContain('Slide pan / zoom');
  expect(button('Save to raw…').disabled).toBe(true);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('default presentation styling uses the recorded filename and applies to its interior markers', async () => {
  const previousFetch = global.fetch;
  const events = [
    { type: 'SharePresentationEvent', time_ms: 0, presentation: 'id-default', presentation_filename: 'default.pdf' },
    { type: 'GotoSlideEvent', time_ms: 5000, presentation: 'id-default', page: 2 },
    { type: 'SharePresentationEvent', time_ms: 10000, presentation: 'id-lecture', presentation_filename: 'Lecture.pdf' },
    { type: 'GotoSlideEvent', time_ms: 15000, presentation: 'id-lecture', page: 2 },
    { type: 'SharePresentationEvent', time_ms: 20000, presentation: 'id-default-again', presentation_filename: 'DEFAULT.PDF' },
    { type: 'GotoSlideEvent', time_ms: 25000, presentation: 'id-default-again', page: 2 },
  ];
  global.fetch = jest.fn(async (url, options) => url.endsWith(`/recordings/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, events }) } : previousFetch(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  const isDefault = element => element.classList.contains('re-default-presentation');
  expect([...container.querySelectorAll('.re-presentation-ribbon')].map(isDefault)).toEqual([true, false, true]);
  const markers = container.querySelectorAll('.re-presentation-marker');
  expect([...markers].map(isDefault)).toEqual([true, false, true]);
  await act(async () => Simulate.click(markers[0]));
  expect(container.querySelector('audio').currentTime).toBe(5);
  expect(button('rawデータへ保存…').disabled).toBe(true);
});

test('audio playback pages the zoomed timeline without seeking or saving edits', async () => {
  await act(async () => Simulate.change(container.querySelector('.re-tools select'), { target: { value: '4' } }));
  const scroll = container.querySelector('.re-timeline-scroll');
  Object.defineProperties(scroll, { clientWidth: { value: 300 }, scrollWidth: { value: 1200 } });
  Object.defineProperty(container.querySelector('.re-timeline'), 'offsetWidth', { value: 1200 });
  scroll.scrollTo = jest.fn();
  const audio = container.querySelector('audio');
  Object.defineProperties(audio, { paused: { configurable: true, value: false }, ended: { value: false } });
  audio.currentTime = 13.5;
  await act(async () => audio.dispatchEvent(new Event('play')));
  expect(scroll.scrollTo).toHaveBeenLastCalledWith({ left: 240, behavior: 'smooth' });
  expect(audio.currentTime).toBe(13.5);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
  Object.defineProperty(audio, 'paused', { value: true });
  await act(async () => audio.dispatchEvent(new Event('pause')));
  scroll.scrollTo.mockClear();
  audio.currentTime = 30;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  expect(scroll.scrollTo).not.toHaveBeenCalled();
});

test('clicking a later time during playback continues timeline paging without pause/play', async () => {
  await act(async () => Simulate.change(container.querySelector('.re-tools select'), { target: { value: '4' } }));
  const scroll = container.querySelector('.re-timeline-scroll');
  const timeline = container.querySelector('.re-timeline');
  Object.defineProperties(scroll, { clientWidth: { value: 300 }, scrollWidth: { value: 1200 } });
  Object.defineProperty(timeline, 'offsetWidth', { value: 1200 });
  timeline.getBoundingClientRect = () => ({ left: 0, width: 1200 });
  timeline.setPointerCapture = jest.fn();
  scroll.scrollTo = jest.fn();
  const audio = container.querySelector('audio');
  Object.defineProperties(audio, { paused: { value: false }, ended: { value: false } });
  audio.currentTime = 5;
  await act(async () => audio.dispatchEvent(new Event('play')));
  expect(scroll.scrollTo).not.toHaveBeenCalled();
  await act(async () => Simulate.pointerDown(timeline, { button: 0, clientX: 285, clientY: 100, pointerId: 1 }));
  const up = new Event('pointerup', { bubbles: true });
  Object.assign(up, { clientX: 285, clientY: 100, pointerId: 1 });
  await act(async () => timeline.dispatchEvent(up));
  expect(audio.currentTime).toBe(14.25);
  expect(scroll.scrollTo).toHaveBeenLastCalledWith({ left: 240, behavior: 'smooth' });
  audio.currentTime = 30;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  expect(scroll.scrollTo).toHaveBeenLastCalledWith({ left: 570, behavior: 'smooth' });
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('reopening restores saved beep intervals without changing the beep preview preference', async () => {
  const beeps = [{ start_ms: 6500, end_ms: 9500 }];
  const checkbox = container.querySelector('.re-audio-settings input[type="checkbox"]');
  await act(async () => { Simulate.change(checkbox, { target: { checked: false } }); });
  global.fetch.mockImplementation(async url => ({ ok: true, json: async () => url.endsWith('/preview')
    ? { status: 'done', result: { audio_url: '/demo.webm', peaks: [] } } : { ...manifest, beep_ranges: beeps } }));
  await act(async () => { Simulate.click(container.querySelector('.re-meeting')); });
  expect(container.querySelector('.beep_ranges .re-bar').getAttribute('data-tooltip')).toContain('00:00:06.500 – 00:00:09.500');
  expect(container.querySelector('.re-audio-settings input[type="checkbox"]').checked).toBe(false);
  expect(useAudioPreview).toHaveBeenLastCalledWith(expect.anything(), beeps, false);
});

test('language, volume, mute, beep preview, speed, zoom and preview split survive reopening the editor', async () => {
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, slides: [{ presentation: 'deck', page: 1, url: '/slide.svg' }],
      assets: [{ id: 'camera', kind: 'video', has_video: true, start_ms: 0, end_ms: 60000 }] }) }
    : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await volume(37);
  await click('ミュート');
  await act(async () => {
    Simulate.change(container.querySelector('.re-audio-settings input[type="checkbox"]'), { target: { checked: false } });
    Simulate.change(container.querySelector('.re-transport select'), { target: { value: '1.5' } });
    Simulate.change(container.querySelector('.re-tools select'), { target: { value: '8' } });
    Simulate.keyDown(container.querySelector('[role="separator"]'), { key: 'ArrowLeft', shiftKey: true });
  });
  await language('en');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<RecordingEditor />));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-language select').value).toBe('en');
  expect(container.querySelector('.re-volume input').value).toBe('37');
  expect(container.querySelector('.re-audio-settings input[type="checkbox"]').checked).toBe(false);
  expect(container.querySelector('.re-transport select').value).toBe('1.5');
  expect(container.querySelector('.re-tools select').value).toBe('8');
  expect(container.querySelector('[role="separator"]').getAttribute('aria-valuenow')).toBe('65');
  const audio = container.querySelector('audio');
  expect(audio.volume).toBeCloseTo(0.37);
  expect(audio.muted).toBe(true);
  expect(audio.playbackRate).toBe(1.5);
  expect(audio.paused).toBe(true);
  expect(readPreferences()).toEqual({ volume: 0.37, muted: true, lastVolume: 0.37, beepPreview: false, rate: 1.5, zoom: 8, detailWaveOpen: false, detailWaveSpan: 10000, previewSplit: 0.65, skipChimeConfirm: false });
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('unmuting from zero after reopening restores the remembered nonzero volume', async () => {
  await volume(37);
  await volume(0);
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<RecordingEditor />));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('audio').volume).toBe(0);
  await click('ミュート解除');
  expect(container.querySelector('audio').volume).toBeCloseTo(0.37);
});

test('resetting a recording preserves listening preferences', async () => {
  await volume(25);
  await click('ミュート');
  await act(async () => Simulate.change(container.querySelector('.re-audio-settings input[type="checkbox"]'), { target: { checked: false } }));
  await openReset();
  await click('確認して初期状態に戻す');
  expect(container.querySelector('audio').volume).toBeCloseTo(0.25);
  expect(container.querySelector('audio').muted).toBe(true);
  expect(container.querySelector('.re-audio-settings input[type="checkbox"]').checked).toBe(false);
});

test('preferences remain editable when browser storage is blocked', async () => {
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Storage disabled'); });
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage disabled'); });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<RecordingEditor />));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await volume(20);
  await act(async () => Simulate.change(container.querySelector('.re-audio-settings input[type="checkbox"]'), { target: { checked: false } }));
  expect(container.querySelector('audio').volume).toBeCloseTo(0.2);
  expect(container.querySelector('.re-audio-settings input[type="checkbox"]').checked).toBe(false);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

test('reset requires confirmation and clears edits, draft and undo without rebuilding', async () => {
  await selectRange();
  await click('ピー音を追加');
  await openReset();
  expect(calls.some(call => call.url.endsWith('/reset'))).toBe(false);
  expect(container.querySelector('.re-reset-review').textContent).toContain('履歴へ退避');
  await click('確認して初期状態に戻す');
  expect(calls.find(call => call.url.endsWith('/reset')).payload).toEqual({ revision: 'revision-one', confirmed: true });
  expect(container.querySelector('.beep_ranges .re-bar')).toBeNull();
  expect(button('↶ 元に戻す').disabled).toBe(true);
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('');
  expect(button('ピー音を追加').disabled).toBe(true);
  expect(container.textContent).toContain('初期状態をrawデータに復元しました');
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(button('録画を再構築…').disabled).toBe(false);
  expect(calls.filter(call => call.url.endsWith('/preview'))).toHaveLength(2);
  expect(calls.some(call => call.url.endsWith('/rebuild'))).toBe(false);
});

test('reset with an unavailable helper explains setup without requiring another raw save', async () => {
  const fetch = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, last_operation: 'reset', playback_sync: 'needs_rebuild', rebuild: { available: false, status: 'not_requested' } }) }
    : fetch(url, options));
  await openReset();
  await click('確認して初期状態に戻す');
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(button('録画を再構築…').disabled).toBe(true);
  await openStatus();
  expect(container.textContent).toContain('rawデータへの再保存は不要');
  await openStatus();
  expect(container.querySelector('#re-rebuild-reason').textContent).toContain('rawデータへの保存や初期化とは別の条件');
  expect(calls.some(call => call.url.endsWith('/save'))).toBe(false);
});

test('unmarked meetings open with no keep intervals and require an explicit interval before saving', async () => {
  const fetch = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, record_ranges: [], record_ranges_persisted: false }) }
    : fetch(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-bar')).toBeNull();
  expect(container.querySelector('.re-selection-overlay')).toBeNull();
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(button('rawデータへ保存…').title).toContain('区間を1つ以上指定');
  expect(button('録画を再構築…').disabled).toBe(true);
  await openStatus();
  expect(container.querySelector('#re-rebuild-reason').textContent).toContain('区間を1つ以上指定');
  expect(calls.some(call => call.url.endsWith('/save'))).toBe(false);
  await closeStatus();
  await selectRange();
  await click('録画に残す');
  expect(button('rawデータへ保存…').disabled).toBe(false);
  expect(button('録画を再構築…').disabled).toBe(true);
  await click('rawデータへ保存…');
  await click('バックアップを作成して保存');
  expect(calls.find(call => call.url.endsWith('/save')).payload.record_ranges).toEqual([{ start_ms: 1000, end_ms: 3000 }]);
});

test('resetting an unmarked original restores empty keep intervals', async () => {
  const fetch = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, record_ranges: [], record_ranges_persisted: false, last_operation: 'reset', playback_sync: 'needs_rebuild' }) }
    : fetch(url, options));
  await openReset();
  await click('確認して初期状態に戻す');
  expect(container.querySelector('.re-bar')).toBeNull();
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(button('録画を再構築…').disabled).toBe(true);
  await openStatus();
  expect(container.querySelector('#re-rebuild-reason').textContent).toContain('区間を1つ以上指定');
  expect(container.textContent).toContain('録画に残す区間は空');
  expect(container.textContent).not.toContain('現在の編集内容はrawデータに保存済み');
  expect(calls.some(call => call.url.endsWith('/save'))).toBe(false);
});

test('BBB processing blocks mutations and explains the disabled rebuild', async () => {
  const fetch = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, rebuild: { available: true, status: 'not_requested', processing: true } }) }
    : fetch(url, options));
  await act(async () => { Simulate.click(container.querySelector('.re-meeting')); });
  await selectRange();
  await click('ピー音を追加');
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(button('録画を再構築…').disabled).toBe(true);
  await openStatus();
  expect(button('初期状態に戻す…').disabled).toBe(true);
  await openStatus();
  expect(container.querySelector('#re-rebuild-reason').textContent).toContain('処理中');
});

test('record-off splits the range and bad time input cannot edit it', async () => {
  await time('選択開始', '00:00:06.500');
  await time('選択終了', '00:00:09.500');
  await click('録画から除外');
  await time('選択開始', '00:61:00');
  expect(container.querySelector('[aria-label="選択開始"]').classList.contains('invalid')).toBe(true);
  await click('下書きを保存');
  expect(calls.find(c => c.url.endsWith('/draft')).payload.record_ranges).toEqual([
    { start_ms: 1000, end_ms: 6500 }, { start_ms: 9500, end_ms: 59000 },
  ]);
});

test('saving refreshes meeting summaries and keeps the current publication badge', async () => {
  await selectRange();
  await click('ピー音を追加');
  await click('rawデータへ保存…');
  await click('バックアップを作成して保存');
  expect(calls.filter(call => call.url.endsWith('/recordings'))).toHaveLength(2);
  expect(container.querySelector('.re-meeting .re-status-unpublished').textContent).toBe('生成済み · 非公開');
  expect(container.querySelector('.re-toast').textContent).not.toContain('/backup/events.xml');
  await openStatus();
  expect(container.querySelector('.re-notification-history').textContent).toContain('XMLバックアップ: /backup/events.xml');
});

test('switching language preserves edits, selection, filter, undo history and media', async () => {
  await time('選択開始', '00:00:06.500');
  await time('選択終了', '00:00:09.500');
  await click('ピー音を追加');
  await act(async () => { Simulate.change(container.querySelector('[aria-label="録画の生成・公開状態"]'), { target: { value: 'unpublished' } }); });
  await act(async () => Simulate.change(container.querySelector('[aria-label="rawデータの状態"]'), { target: { value: 'present' } }));
  const requests = calls.length;
  const audio = container.querySelector('audio');
  await language('en');
  expect(container.querySelector('.re-brand').textContent).toBe('BigBlueButton');
  expect(document.title).toBe('BigBlueButton · Recording editor');
  expect(document.documentElement.lang).toBe('en');
  expect(container.querySelector('.re-header strong').textContent).toBe('Recording editor');
  expect(container.querySelector('[aria-label="Selection start"]').value).toBe('00:00:06.500');
  expect(container.querySelector('.beep_ranges .re-bar').getAttribute('data-tooltip')).toContain('00:00:06.500');
  expect(container.querySelector('[aria-label="Generation / publication status"]').value).toBe('unpublished');
  expect(container.querySelector('[aria-label="Raw data status"]').value).toBe('present');
  expect(container.querySelector('.re-status-unpublished').textContent).toBe('Generated · Unpublished');
  expect(container.querySelector('.re-dirty').textContent).toContain('Unsaved changes');
  expect(container.querySelector('audio')).toBe(audio);
  expect(calls).toHaveLength(requests);
  expect(localStorage.getItem(LANGUAGE_KEY)).toBe('en');
  await click('↶ Undo');
  expect(container.querySelector('[aria-label="Intervals to replace with beeps 1 start"]')).toBeNull();
  await click('↷ Redo');
  await click('Save draft');
  expect(container.textContent).toContain('Draft saved. Raw data has not been changed.');
  expect(calls.find(c => c.url.endsWith('/draft')).payload.beep_ranges).toEqual([{ start_ms: 6500, end_ms: 9500 }]);
  await language('ja');
  expect(container.textContent).toContain('下書きを保存しました。rawデータは変更していません。');
  expect(container.querySelector('.beep_ranges .re-bar').getAttribute('data-tooltip')).toContain('00:00:06.500 – 00:00:09.500');
});

test('warnings, save review, errors and completed messages follow the selected language', async () => {
  const warned = { ...manifest, warnings: ['rawデータがありません。'],
    events: [{ type: 'PublicChatEvent', time_ms: 0, name: '参加者', message: 'rawデータがありません。' }] };
  global.fetch.mockImplementation(async url => ({ ok: true, json: async () => url.endsWith('/preview')
    ? { status: 'done', result: { audio_url: '/demo.webm', peaks: [] } } : warned }));
  await act(async () => { Simulate.click(container.querySelector('.re-meeting')); });
  await language('en');
  await openStatus();
  expect(container.querySelector('.re-warnings').textContent).toContain('Raw data is missing.');
  await closeStatus();
  await act(async () => Simulate.click(container.querySelector('.re-events h3 button')));
  // User content is kept exactly as recorded, even when it resembles a diagnostic.
  expect(container.querySelector('.re-events').textContent).toContain('参加者: rawデータがありません。');
  await selectRange();
  await click('Add beep');
  await click('Save to raw…');
  expect(container.querySelector('.re-review').textContent).toContain('Keep: 1 interval / Beep: 1 interval');
  global.fetch.mockImplementation(async () => ({ ok: false, json: async () => ({ error: 'events.xmlが変更されています。会議を読み直してください。' }) }));
  await click('Back up and save');
  expect(container.querySelector('.re-save-review [role="alert"]').textContent).toBe('events.xml has changed. Reload the meeting.');
  await language('ja');
  expect(container.querySelector('.re-save-review [role="alert"]').textContent).toBe('events.xmlが変更されています。会議を読み直してください。');
});


const shortScreen = { id: 'short-screen', kind: 'deskshare', start_ms: 1000, end_ms: 59000,
  has_video: true, file_duration_ms: 20000, video_end_pts: 20, start_pts: 0, url: '/short.webm', relative: 'deskshare/short.webm' };

test('missing screen video is distinct in both tracks and raw review lists only kept gaps without blocking save', async () => {
  await openCuts({ assets: [shortScreen], record_ranges_persisted: false });
  const missing = container.querySelector('.deskshare .re-clip-no-video');
  expect(missing.textContent).toBe('映像データなし');
  expect(missing.getAttribute('aria-label')).toContain('00:00:21.000 – 00:00:59.000');
  expect(container.querySelector('.re-content-missing-video').textContent).toBe('映像データなし');
  expect(container.querySelector('.re-missing-screen-warning')).toBeNull();
  await click('rawデータへ保存…');
  const warning = container.querySelector('.re-save-review .re-missing-screen-warning');
  expect(warning.textContent).toContain('完成録画の画像を保証するものではありません');
  expect([...warning.querySelectorAll('li')].map(node => node.textContent)).toEqual([
    '00:00:21.000 → 00:00:30.000', '00:00:40.000 → 00:00:59.000',
  ]);
  expect(button('バックアップを作成して保存').disabled).toBe(false);
  expect(calls.some(call => call.url.endsWith('/save'))).toBe(false);
  await language('en');
  expect(warning.textContent).toContain('Kept intervals include missing screen-sharing video');
  expect(warning.textContent).toContain('may show a blank image');
  await click('Back up and save');
  const saved = calls.find(call => call.url.endsWith('/save'));
  expect(saved.payload.record_ranges).toEqual(cutRanges);
});

test('rebuild also warns about kept missing video, and excluding that interval removes the warning', async () => {
  await openCuts({ assets: [shortScreen] });
  await click('録画を再構築…');
  expect(container.querySelector('.re-rebuild-review .re-missing-screen-warning')).not.toBeNull();
  await click('閉じる');
  await openCuts({ assets: [shortScreen], record_ranges: [{ start_ms: 1000, end_ms: 21000 }], record_ranges_persisted: false });
  await click('rawデータへ保存…');
  expect(container.querySelector('.re-save-review .re-missing-screen-warning')).toBeNull();
});

test('raw review explains audio file changes before sending a save request', async () => {
  await selectRange();
  await click('ピー音を追加');
  await click('rawデータへ保存…');
  const review = container.querySelector('.re-review');
  expect(review.textContent).toContain('rawデータ内に別名ファイルを追加してXMLの参照先を切り替えます');
  expect(review.textContent).toContain('元ファイルとバックアップは保持します');
  expect(calls.some(call => call.url.endsWith('/save'))).toBe(false);
  await language('en');
  expect(review.textContent).toContain('All microphone audio and screen-sharing audio');
  expect(review.textContent).toContain('Original files and backups are retained');
});

test('rebuild requires saved edits and a separate confirmation, then reports a request not completion', async () => {
  await selectRange();
  await click('ピー音を追加');
  expect(button('録画を再構築…').disabled).toBe(true);
  await click('↶ 元に戻す');
  await click('録画を再構築…');
  expect(calls.some(call => call.url.endsWith('/rebuild'))).toBe(false);
  const review = container.querySelector('.re-rebuild-review');
  expect(review.textContent).toContain('削除され、作り直されます');
  expect(review.textContent).toContain('公開度は自動復元されません');
  expect(review.textContent).toContain('Greenlightのデフォルトに戻る場合');
  await language('en');
  expect(review.textContent).toContain('Unsaved edits and drafts are not included');
  expect(review.textContent).toContain('resetting them to Greenlight defaults');
  await click('Confirm and request rebuild');
  const rebuild = calls.find(call => call.url.endsWith('/rebuild'));
  expect(rebuild.payload).toEqual({ revision: 'revision-one', confirmed: true });
  expect(rebuild.headers['X-BBB-Editor']).toBe('1');
  expect(container.textContent).toContain('It is not complete yet');
  expect(button('Rebuild recording…').disabled).toBe(true);
  expect(button('Save to raw…').disabled).toBe(true);
  expect(calls.some(call => call.url.endsWith('/save'))).toBe(false);
});

test('rebuild helper absence is visible and prevents submitting a request', async () => {
  global.fetch.mockImplementation(async url => ({ ok: true, json: async () => url.endsWith('/preview')
    ? { status: 'done', result: { audio_url: '/demo.webm', peaks: [] } }
    : { ...manifest, rebuild: { available: false, status: 'not_requested' } } }));
  await act(async () => { Simulate.click(container.querySelector('.re-meeting')); });
  expect(button('録画を再構築…').disabled).toBe(true);
  await openStatus();
  expect(container.querySelector('#re-rebuild-reason').textContent).toContain('未設置');
  expect(container.querySelector('.re-block-reason code').textContent).toBe('sudo bash editor/deploy/install-rebuild-helper.sh');
});

test('completed rebuild reminders live in status details until explicitly acknowledged', async () => {
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, rebuild: { available: true, status: 'completed' } }) }
    : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-visibility-check')).toBeNull();
  expect(container.querySelector('.re-attention-count').textContent).toBe('1');
  await openStatus();
  expect(container.querySelector('.re-visibility-check')).not.toBeNull();
  await closeStatus();
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await openStatus();
  expect(container.querySelector('.re-visibility-check')).not.toBeNull();
  await click('公開状態を確認済みにする');
  expect(container.querySelector('.re-visibility-check')).toBeNull();
  await closeStatus();
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await openStatus();
  expect(container.querySelector('.re-visibility-check')).toBeNull();
});

test('a completed rebuild reminder survives toast expiry and the next editing action', async () => {
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith('/rebuild')
    ? { ok: true, json: async () => ({ status: 'done', result: { available: true, status: 'completed' } }) }
    : original(url, options));
  jest.useFakeTimers();
  try {
    await click('録画を再構築…'); await click('確認して再構築を依頼');
    expect(container.querySelector('.re-toast')).not.toBeNull();
    await act(async () => jest.advanceTimersByTime(5000));
    expect(container.querySelector('.re-toast')).toBeNull();
    await selectRange(); await click('ピー音を追加');
    await openStatus();
    expect(container.querySelector('.re-visibility-check')).not.toBeNull();
    expect(container.querySelector('.re-notification-history').textContent).toContain('再構築が完了しました');
  } finally { jest.useRealTimers(); }
});

test('polling completion updates the toast and state without opening a dialog', async () => {
  jest.useFakeTimers();
  try {
    await click('録画を再構築…'); await click('確認して再構築を依頼');
    const original = global.fetch.getMockImplementation();
    global.fetch.mockImplementation(async (url, options) => !options?.method && url.endsWith('/rebuild')
      ? { ok: true, json: async () => ({ available: true, status: 'completed' }) }
      : url.endsWith(`/${id}`)
        ? { ok: true, json: async () => ({ ...manifest, rebuild: { available: true, status: 'completed' } }) }
        : original(url, options));
    await act(async () => jest.advanceTimersByTime(5000));
    expect(container.querySelector('.re-toast-message').textContent).toContain('録画の再構築が完了しました');
    expect(container.querySelector('.re-state-dialog')).toBeNull();
    await openStatus();
    expect(container.querySelector('.re-visibility-check').textContent).toContain('Greenlight側で設定し直してください');
    await language('en');
    expect(container.querySelector('.re-visibility-check').textContent).toContain('Check recording visibility after rebuilding');
    await language('ja'); await closeStatus();
    expect(button('rawデータへ保存…').disabled).toBe(true);
    expect(button('録画を再構築…').disabled).toBe(false);
    await selectRange(); await click('ピー音を追加');
    expect(button('rawデータへ保存…').disabled).toBe(false);
  } finally { jest.useRealTimers(); }
});

test('detailed waveform is opt-in, shares selection with beep editing, and saves its display preferences', async () => {
  const previous = global.fetch.getMockImplementation();
  const detailedUrl = `/recording-editor/api/recordings/${id}/preview/${'a'.repeat(24)}/audio.webm`;
  global.fetch.mockImplementation(async (url, options) => {
    if (url.endsWith('/preview')) return { ok: true, json: async () => ({ status: 'done', result: { audio_url: detailedUrl, peaks: [] } }) };
    if (url.includes('/waveform/')) return { ok: true, json: async () => ({ start_ms: Number(url.split('/').pop()) * 10000,
      step_ms: 10, min: [-0.2], max: [0.4] }) };
    return previous(url, options);
  });
  try {
    await act(async () => Simulate.click(container.querySelector('.re-meeting')));
    await act(async () => new Promise(resolve => setTimeout(resolve, 180)));
    expect(global.fetch.mock.calls.some(([url]) => url.includes('/waveform/'))).toBe(false);
    await click('詳細波形を表示');
    await act(async () => new Promise(resolve => setTimeout(resolve, 180)));
    expect(global.fetch.mock.calls.filter(([url]) => url.includes('/waveform/'))).toHaveLength(1);
    const plot = container.querySelector('.re-detail-plot');
    plot.getBoundingClientRect = () => ({ left: 0, width: 500 });
    plot.setPointerCapture = jest.fn();
    await act(async () => {
      Simulate.pointerDown(plot, { button: 0, clientX: 50, pointerId: 1 });
      Simulate.pointerMove(plot, { clientX: 100, pointerId: 1 });
      Simulate.pointerUp(plot, { clientX: 100, pointerId: 1 });
    });
    expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:01.000');
    expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:02.000');
    expect(container.querySelector('.re-selection-overlay')).not.toBeNull();
    await click('ピー音を追加');
    expect(container.querySelector('.beep_ranges .re-bar').getAttribute('data-tooltip')).toContain('00:00:01.000 – 00:00:02.000');
    expect(container.querySelector('.re-detail-record-range').style.left).toBe('10%');
    await click('録画から除外');
    expect(container.querySelector('.re-detail-record-range').style.left).toBe('20%');
    expect(container.querySelector('.re-detail-record-range').dataset.tooltip).toContain('00:00:02.000 – 00:00:59.000');
    await click('録画に残す');
    expect(container.querySelector('.re-detail-record-range').style.left).toBe('10%');
    expect(global.fetch.mock.calls.filter(([url]) => url.includes('/waveform/'))).toHaveLength(1);
    expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
    await act(async () => Simulate.change(container.querySelector('.re-detail-tools select'), { target: { value: '5000' } }));
    expect(readPreferences()).toEqual(expect.objectContaining({ detailWaveOpen: true, detailWaveSpan: 5000 }));
    await click('詳細波形を閉じる');
    expect(container.querySelector('.re-detail-wave--collapsed')).not.toBeNull();
    expect(container.querySelector('.re-detail-plot')).toBeNull();
  } finally { global.fetch.mockImplementation(previous); }
});

test('changing timeline zoom centers the paused playhead and preserves playback and selection', async () => {
  await selectRange();
  const timeline = container.querySelector('.re-timeline');
  const scroller = container.querySelector('.re-timeline-scroll');
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 1000 });
  Object.defineProperty(timeline, 'offsetWidth', { configurable: true, get: () => parseFloat(timeline.style.width) * 10 });
  Object.defineProperty(scroller, 'scrollWidth', { configurable: true, get: () => timeline.offsetWidth });
  const audio = container.querySelector('audio');
  audio.currentTime = 30;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  expect(audio.paused).toBe(true);
  expect(scroller.scrollLeft).toBe(0);
  const before = calls.length;
  for (const [zoom, left] of [[4, 1500], [8, 3500], [2, 500], [1, 0]]) {
    await act(async () => Simulate.change(container.querySelector('.re-tools select'), { target: { value: String(zoom) } }));
    expect(scroller.scrollLeft).toBe(left);
    expect(audio.currentTime).toBe(30);
    expect(audio.paused).toBe(true);
    expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:01.000');
    expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:03.000');
  }
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(calls).toHaveLength(before);
});

test('editor navigation identifies new seeks for both screen sharing and webcams, but audio ticks do not', async () => {
  const previous = global.fetch.getMockImplementation();
  const assets = ['deskshare', 'video'].map(kind => ({ id: kind, kind, has_video: true, start_ms: 0, end_ms: 60000, url: `/${kind}.webm` }));
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, assets }) } : previous(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  const latest = kind => VideoPreview.mock.calls.filter(([props]) => props.clip.kind === kind).slice(-1)[0][0];
  const first = latest('deskshare').seekVersion;
  expect(latest('video').seekVersion).toBe(first);
  await time('再生位置', '00:00:20.000');
  for (const kind of ['deskshare', 'video']) {
    expect(latest(kind)).toEqual(expect.objectContaining({ time: 20000, seekVersion: first + 1 }));
  }
  const audio = container.querySelector('audio');
  audio.currentTime = 20.1;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  for (const kind of ['deskshare', 'video']) {
    expect(latest(kind)).toEqual(expect.objectContaining({ time: 20100, seekVersion: first + 1 }));
  }
  await time('再生位置', '00:00:05.000');
  for (const kind of ['deskshare', 'video']) {
    expect(latest(kind)).toEqual(expect.objectContaining({ time: 5000, seekVersion: first + 2 }));
  }
  expect(button('rawデータへ保存…').disabled).toBe(true);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('overview clock responds to unsaved keep/chime edits and keeps original-time seeking', async () => {
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest,
      record_ranges: [{ start_ms: 10000, end_ms: 20000 }, { start_ms: 30000, end_ms: 40000 }],
      cut_chime_gaps: [{ start_ms: 20000, end_ms: 30000 }] }) } : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  const positionLabel = container.querySelector('.re-transport input.re-time').getAttribute('aria-label');
  await time(positionLabel, '00:00:35.000');
  expect(container.querySelector('.re-transport .re-edited-position').textContent).toBe('00:00:15.250');
  expect(container.querySelector('.re-transport').textContent).toContain('編集後（現在の設定）');
  const requestsBefore = calls.length;
  await time('選択開始', '00:00:10.000');
  await time('選択終了', '00:00:11.000');
  await click('録画から除外');
  expect(container.querySelector('.re-edited-position').textContent).toBe('00:00:14.250');
  await chimeAction('チャイムを全消去');
  expect(container.querySelector('.re-edited-position').textContent).toBe('00:00:14.000');
  expect(container.querySelector('.re-transport input.re-time').value).toBe('00:00:35.000');
  expect(calls).toHaveLength(requestsBefore);
  await time(positionLabel, '00:00:25.000');
  expect(container.querySelector('.re-edited-position').textContent).toContain('録画対象外');
  expect(container.querySelector('.re-edited-position').textContent).toContain('00:00:09.000');
  await language('en');
  expect(container.querySelector('.re-transport').textContent).toContain('Edited time (current settings)');
  expect(container.querySelector('.re-edited-position').textContent).toContain('Not in recording');
});


test('keep and beep tracks directly follow audio, ahead of detail and visual tracks', async () => {
  await click('詳細波形を表示');
  const before = (first, second) => expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const panel = container.querySelector('.re-selection-panel');
  expect(panel.contains(button('▶ 再生'))).toBe(true);
  expect(panel.contains(container.querySelector('.re-transport select'))).toBe(true);
  before(panel, container.querySelector('.re-audio-waveforms'));
  const waveforms = container.querySelector('.re-audio-waveforms');
  expect(waveforms.firstElementChild.className).toBe('re-timeline-scroll');
  expect(waveforms.firstElementChild.nextElementSibling.className).toBe('re-detail-wave');
  before(waveforms, container.querySelector('.re-track-scroll'));
  before(container.querySelector('.re-track-scroll'), container.querySelector('.re-audio-settings'));
  const overview = waveforms.querySelector('.re-timeline');
  expect(overview.querySelector('.re-wave').nextElementSibling.className).toBe('re-edit-tracks');
  const edits = overview.querySelector('.re-edit-tracks');
  expect(edits.children[0].classList.contains('record_ranges')).toBe(true);
  expect(edits.children[1].classList.contains('beep_ranges')).toBe(true);
  expect(overview.querySelector('.record_ranges .re-chime-settings-toggle')).not.toBeNull();
  expect(container.querySelector('.re-chime-settings')).toBeNull();
  expect(container.querySelector('.re-range-list')).toBeNull();
  expect(container.querySelector('.re-detail-tools').textContent).not.toContain('ドラッグ');
  expect(container.querySelector('audio')).toBe(container.querySelector('.re-audio-settings audio'));
});

test('overview and track scrolls stay aligned in either direction and after zoom centering', async () => {
  const overview = container.querySelector('.re-timeline-scroll');
  const tracks = container.querySelector('.re-track-scroll');
  const timeline = container.querySelector('.re-timeline');
  Object.defineProperty(overview, 'clientWidth', { value: 300 });
  Object.defineProperty(timeline, 'offsetWidth', { get: () => parseFloat(timeline.style.width) * 3 });
  Object.defineProperty(overview, 'scrollWidth', { get: () => timeline.offsetWidth });
  const audio = container.querySelector('audio');
  audio.currentTime = 30;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  await act(async () => Simulate.change(container.querySelector('.re-tools select'), { target: { value: '4' } }));
  expect(overview.scrollLeft).toBe(450);
  expect(tracks.scrollLeft).toBe(450);
  await act(async () => { overview.scrollLeft = 600; overview.dispatchEvent(new Event('scroll')); });
  expect(tracks.scrollLeft).toBe(600);
  await act(async () => { tracks.scrollLeft = 200; tracks.dispatchEvent(new Event('scroll')); });
  expect(overview.scrollLeft).toBe(200);
  expect(audio.currentTime).toBe(30);
  expect(calls.some(call => /\/(save|draft|reset)$/.test(call.url))).toBe(false);
});

test('click and drag selection work in the separate track pane', async () => {
  const overview = container.querySelector('.re-timeline');
  const tracks = container.querySelector('.re-track-timeline');
  overview.getBoundingClientRect = () => ({ left: 100, width: 600 });
  tracks.setPointerCapture = jest.fn();
  await selectRange();
  await timelineClick(tracks, 115, { shiftKey: false });
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:03.000');
  expect(container.querySelector('audio').currentTime).toBe(1.5);
  await act(async () => {
    for (const [type, clientX] of [['pointerdown', 200], ['pointermove', 300], ['pointerup', 300]]) {
      const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
      Object.assign(event, { pointerId: 1 }); tracks.dispatchEvent(event);
    }
  });
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:10.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:20.000');
});


test('events start collapsed at the bottom, toggle and seek, and reset on reopening a recording', async () => {
  const previous = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, events: [{ type: 'PublicChatEvent', time_ms: 1000, name: 'Speaker', message: 'Event test' }] }) }
    : previous(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  const section = container.querySelector('.re-events');
  const toggle = section.querySelector('h3 button');
  expect(section.parentElement.lastElementChild).toBe(section);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(section.querySelector('#re-event-list')).toBeNull();
  await time('再生位置', '00:00:05.000');
  await act(async () => Simulate.click(toggle));
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(section.textContent).toContain('Speaker: Event test');
  const before = calls.length;
  await act(async () => Simulate.click(section.querySelector('#re-event-list button')));
  expect(container.querySelector('audio').currentTime).toBe(1);
  expect(calls).toHaveLength(before);
  await act(async () => Simulate.click(toggle));
  expect(section.querySelector('#re-event-list')).toBeNull();
  await act(async () => Simulate.click(toggle));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-events h3 button').getAttribute('aria-expanded')).toBe('false');
});

test('deleting an orphan from the list refreshes results and releases the shared busy state', async () => {
  const orphanId = `${'b'.repeat(40)}-1700000000000`;
  const original = global.fetch.getMockImplementation();
  let deleted = false;
  global.fetch.mockImplementation(async (url, options) => {
    if (url.endsWith('/recordings')) return { ok: true, json: async () => deleted ? [] : [{ id: orphanId, name: 'Orphan',
      publication_status: 'not_generated', generation_status: 'not_generated', raw_data_status: 'missing', recording_status: 'unknown', raw_available: false }] };
    if (url.endsWith(`/${orphanId}/deletion`)) return { ok: true, json: async () => options?.method === 'POST'
      ? { status: 'queued', id: 'f'.repeat(24) } : { revision: 'a'.repeat(64), file_count: 0, bytes: 0, entries: [], command: `bbb-record --delete ${orphanId}`, retained: '/editor/history' } };
    if (url.includes('/jobs/')) { deleted = true; return { ok: true, json: async () => ({ status: 'done', result: { deleted: true } }) }; }
    return original(url, options);
  });
  await act(async () => Simulate.click(container.querySelector('.re-sidebar-title button')));
  await act(async () => Simulate.click(container.querySelector('.re-delete-candidate')));
  const dialog = document.querySelector('.re-delete-dialog');
  await act(async () => Simulate.change(dialog.querySelector('input'), { target: { value: orphanId } }));
  await act(async () => {
    Simulate.click(dialog.querySelectorAll('button')[1]);
    await new Promise(resolve => setTimeout(resolve, 800));
  });
  expect(document.querySelector('.re-delete-dialog')).toBeNull();
  expect(container.querySelector('.re-delete-candidate')).toBeNull();
  expect(container.querySelector('.re-success').textContent).toContain('BBB');
  expect(container.querySelector('.re-sidebar-title button').disabled).toBe(false);
  expect(container.querySelector('.re-notice')).toBeNull();
});

test('playback clock updates skip meeting-list calculations while the playhead still advances', async () => {
  const formatDate = jest.spyOn(Date.prototype, 'toLocaleString');
  const audio = container.querySelector('audio');
  const requests = calls.length;
  // Use the native media listener that shares the 100 ms clock's tick handler.
  // Separate commits ensure React cannot hide list renders by batching ticks.
  for (let i = 1; i <= 100; i += 1) {
    await act(async () => {
      audio.currentTime = i / 10;
      audio.dispatchEvent(new Event('seeked'));
    });
  }
  expect(parseFloat(container.querySelector('.re-playhead').style.left)).toBeCloseTo(100 / 6);
  expect(container.querySelector('.re-meeting.active')).not.toBeNull();
  expect(formatDate).not.toHaveBeenCalled();
  expect(calls).toHaveLength(requests);

  // A real data refresh must still recalculate rows and keep actions usable.
  await act(async () => Simulate.click(container.querySelector('[title="一覧を更新"]')));
  expect(formatDate).toHaveBeenCalled();
  expect(calls.filter(call => call.url.endsWith('/recordings'))).toHaveLength(2);
});

test('memoized meeting actions pause the current audio after it has been replaced', async () => {
  const previous = container.querySelector('audio');
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  const current = container.querySelector('audio');
  expect(current).not.toBe(previous);
  HTMLMediaElement.prototype.pause.mockClear();
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(HTMLMediaElement.prototype.pause.mock.instances).toContain(current);
  expect(HTMLMediaElement.prototype.pause.mock.instances).not.toContain(previous);
});

test('audio-only recordings omit absent visual panes and camera, screen and external tracks', () => {
  expect(container.querySelector('.re-preview')).toBeNull();
  expect(container.querySelector('.re-track.video')).toBeNull();
  expect(container.querySelector('.re-track.deskshare')).toBeNull();
  expect(container.querySelector('.re-external-track')).toBeNull();
  expect(container.querySelector('.re-tools .re-detail-toggle')).toBeNull();
  expect(container.querySelector('.re-detail-wave .re-detail-toggle')).not.toBeNull();
  expect(button('現在位置を開始点に')).toBeDefined();
  expect(button('現在位置を終了点に')).toBeDefined();
});

test('visual presence is based on the whole recording and single-camera preview keeps its space between clips', async () => {
  const original = global.fetch.getMockImplementation();
  const camera = { id: 'later-camera', kind: 'video', has_video: true, start_ms: 10000, end_ms: 30000, url: '/camera.webm' };
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, assets: [camera] }) } : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-track.video')).not.toBeNull();
  expect(container.querySelector('.re-track.deskshare')).toBeNull();
  expect(container.querySelector('.re-external-track')).toBeNull();
  expect(container.querySelector('.re-cameras')).not.toBeNull();
  expect(container.querySelector('.re-content-preview')).toBeNull();
  expect(container.querySelector('[role="separator"]')).toBeNull();
  const pane = container.querySelector('.re-preview');
  const audio = container.querySelector('audio');
  for (const position of [20, 40]) {
    await act(async () => { audio.currentTime = position; audio.dispatchEvent(new Event('seeked')); });
    expect(container.querySelector('.re-preview')).toBe(pane);
    expect(container.querySelector('.re-track.video')).not.toBeNull();
  }
});

test('screen and recorded external video tracks remain visible when they exist without adding a camera pane', async () => {
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest,
      assets: [{ id: 'screen', kind: 'deskshare', has_video: true, start_ms: 10000, end_ms: 30000 }],
      events: [{ type: 'StartExternalVideoRecordEvent', time_ms: 35000, url: 'https://example.test/video.mp4', title: 'Recorded video' }],
    }) } : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-track.deskshare')).not.toBeNull();
  expect(container.querySelector('.re-external-ribbon').textContent).toBe('Recorded video');
  expect(container.querySelector('.re-content-preview')).not.toBeNull();
  expect(container.querySelector('.re-cameras')).toBeNull();
  expect(container.querySelector('[role="separator"]')).toBeNull();
});

test('cut buttons toggle without seeking or changing the current selection, including Shift-click', async () => {
  await openCuts(); await selectRange();
  const selection = () => [...container.querySelectorAll('.re-selection input')].map(input => input.value);
  const before = selection(), audio = container.querySelector('.re-audio-settings audio');
  audio.currentTime = 5;
  const toggle = container.querySelector('.re-chime-toggle');
  await act(async () => {
    toggle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, shiftKey: true, button: 0, clientX: 300 }));
    Simulate.click(toggle);
  });
  expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
  expect(selection()).toEqual(before); expect(audio.currentTime).toBe(5);
  await click('確認して有効にする');
  expect(cues()).toHaveLength(1);
  await act(async () => Simulate.click(container.querySelector('.re-chime-cue')));
  expect(cues()).toHaveLength(0);
  expect(selection()).toEqual(before); expect(audio.currentTime).toBe(5);
});

test('settings are a dismissible recording-track popover and audition uses only the sample audio', async () => {
  await openCuts();
  expect(document.querySelector('.re-chime-settings-popover')).toBeNull();
  await openChimeSettings();
  const popover = document.querySelector('.re-chime-settings-popover');
  expect(popover.getAttribute('role')).toBe('dialog');
  const audio = container.querySelector('.re-audio-settings audio'), sample = container.querySelector('.re-chime-sample');
  const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  await click('チャイムを試聴');
  expect(play.mock.instances).toContain(sample); expect(play.mock.instances).not.toContain(audio);
  await act(async () => Simulate.keyDown(popover, { key: 'Escape' }));
  expect(document.querySelector('.re-chime-settings-popover')).toBeNull();
  expect(document.activeElement).toBe(container.querySelector('.re-chime-settings-toggle'));
  await openChimeSettings();
  await act(async () => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(document.querySelector('.re-chime-settings-popover')).toBeNull();
});

test('cluster menu pointer actions never reach timeline selection handlers through a portal', async () => {
  await openCuts({ record_ranges: [{ start_ms: 0, end_ms: 1000 }, { start_ms: 1020, end_ms: 1022 }, { start_ms: 1042, end_ms: 59000 }] });
  await selectRange();
  const audio = container.querySelector('.re-audio-settings audio'); audio.currentTime = 10;
  const selection = [...container.querySelectorAll('.re-selection input')].map(input => input.value);
  await act(async () => Simulate.click(container.querySelector('.re-chime-cluster')));
  const action = document.querySelector('[role="menuitemcheckbox"]');
  await act(async () => {
    action.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, shiftKey: true, clientX: 900 }));
    action.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, shiftKey: true, clientX: 900 }));
    Simulate.click(action);
  });
  expect([...container.querySelectorAll('.re-selection input')].map(input => input.value)).toEqual(selection);
  expect(audio.currentTime).toBe(10);
  expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
});

test('warnings and draft actions are opt-in and loading a draft returns to the editor', async () => {
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, warnings: ['素材がありません: mic.webm'],
      draft: { revision: manifest.revision, record_ranges: manifest.record_ranges, beep_ranges: [{ start_ms: 2000, end_ms: 3000 }] } }) }
    : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelector('.re-title').nextElementSibling.className).toContain('re-selection-panel');
  expect(container.querySelector('.re-warnings,.re-draft,.re-state-dialog')).toBeNull();
  await openStatus();
  expect(container.querySelector('.re-state-dialog').tagName).toBe('DIALOG');
  expect(container.querySelector('.re-state-dialog').getAttribute('open')).not.toBeNull();
  expect(container.querySelector('.re-warnings').textContent).toContain('mic.webm');
  await click('下書きを読み込む');
  expect(container.querySelector('.re-state-dialog')).toBeNull();
  expect(container.querySelector('.beep_ranges .re-bar')).not.toBeNull();
  expect(button('rawデータへ保存…').disabled).toBe(false);
});

test('dismissing an audio failure keeps it reviewable and switching recordings clears its notification scope', async () => {
  await act(async () => Simulate.error(container.querySelector('.re-audio-settings audio')));
  await act(async () => Simulate.click(container.querySelector('.re-toast-message')));
  expect(container.querySelector('.re-toast')).toBeNull();
  expect(container.querySelector('.re-attention-count').textContent).toBe('1');
  await openStatus();
  expect(container.querySelector('.re-state-dialog [role="alert"]').textContent).toContain('プレビュー音声を読み込めません');
  await click('エラーを確認済みにする');
  expect(container.querySelector('.re-attention-count')).toBeNull();
  expect(container.querySelector('.re-notification-history').textContent).toContain('プレビュー音声を読み込めません');
  await closeStatus();
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await openStatus();
  expect(container.querySelector('.re-notification-history').textContent).not.toContain('プレビュー音声を読み込めません');
});

test('expired progress does not cancel the job or unlock controls and completion produces a new toast', async () => {
  let complete;
  const original = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => url.endsWith('/preview')
    ? new Promise(resolve => { complete = () => resolve({ ok: true, json: async () => ({ status: 'done', result: { audio_url: '/demo.webm', peaks: [], cache_reused: true } }) }); })
    : original(url, options));
  jest.useFakeTimers();
  try {
    await act(async () => Simulate.click(container.querySelector('.re-meeting')));
    expect(container.querySelector('.re-toast')).not.toBeNull();
    await act(async () => jest.advanceTimersByTime(5000));
    expect(container.querySelector('.re-toast')).toBeNull();
    expect(container.querySelector('.re-working-compact')).not.toBeNull();
    expect(button('下書きを保存').disabled).toBe(true);
    await openStatus();
    expect(container.querySelector('.re-state-dialog [role="status"]').textContent).toContain('素材を読み込んでいます');
    await closeStatus();
    await act(async () => complete());
    expect(container.querySelector('.re-working-compact')).toBeNull();
    expect(container.querySelector('.re-toast-message').textContent).toContain('再利用しました');
    expect(button('下書きを保存').disabled).toBe(false);
  } finally { jest.useRealTimers(); }
});

test('visibility acknowledgement follows the rebuild request rather than subsequent raw saves', async () => {
  const original = global.fetch.getMockImplementation();
  let revision = manifest.revision, requestId = 'rebuild-one';
  global.fetch.mockImplementation(async (url, options) => url.endsWith(`/${id}`)
    ? { ok: true, json: async () => ({ ...manifest, revision, rebuild: { available: true, status: 'completed', request_id: requestId } }) }
    : original(url, options));
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await openStatus(); await click('公開状態を確認済みにする'); await closeStatus();
  revision = 'new-raw-revision';
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await openStatus(); expect(container.querySelector('.re-visibility-check')).toBeNull(); await closeStatus();
  requestId = 'rebuild-two';
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  await openStatus(); expect(container.querySelector('.re-visibility-check')).not.toBeNull();
});

test('draft success preserves an audio failure until it is reviewed or audio actually recovers', async () => {
  const audio = container.querySelector('.re-audio-settings audio');
  await act(async () => Simulate.error(audio));
  await click('下書きを保存');
  expect(container.querySelector('.re-attention-count').textContent).toBe('1');
  await openStatus();
  expect(container.querySelector('.re-state-dialog [role="alert"]').textContent).toContain('プレビュー音声を読み込めません');
  await closeStatus();
  await act(async () => Simulate.canPlay(audio));
  expect(container.querySelector('.re-attention-count')).toBeNull();
  await openStatus();
  expect(container.querySelector('.re-notification-history').textContent).toContain('プレビュー音声を読み込めません');
});

const contentFixture = {
  ...manifest, content_edit_supported: true, content_overrides: [],
  slides: [{ presentation: 'deck', page: 1, url: '/slide.svg' }],
  events: [{ type: 'SharePresentationEvent', time_ms: 0, presentation: 'deck', page: 1 }],
  assets: [{ id: 'shared-screen', kind: 'deskshare', has_video: true, start_ms: 0, end_ms: 60000, url: '/screen.webm' }],
  content_segments: [[0, 20000, 'screen'], [20000, 40000, 'slides'], [40000, 60000, 'screen']].map(([start_ms, end_ms, source]) => ({
    start_ms, end_ms, source, inferred: false, available: true, screen_available: true, slides_available: true, editable: true,
  })),
};
async function openContent(extra = {}) {
  VideoPreview.mockImplementation(() => <div>video preview</div>);
  const previous = global.fetch.getMockImplementation();
  let saved = { ...contentFixture, ...extra };
  global.fetch.mockImplementation(async (url, options) => {
    if (url.endsWith(`/${id}`)) return { ok: true, json: async () => saved };
    if (url.endsWith('/save')) { const data = JSON.parse(options.body); saved = { ...saved, ...data, revision: 'content-saved' }; }
    return previous(url, options);
  });
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
}
async function chooseContent(source) {
  await click('表示内容を変更…');
  const input = container.querySelector(`.re-content-dialog input[value="${source}"]`);
  await act(async () => Simulate.change(input));
  await click('この範囲に適用');
}

test('recorded foreground switches change the used source while both materials remain visible', async () => {
  await openContent();
  const audio = container.querySelector('.re-audio-settings audio');
  const screenPreview = container.querySelector('.re-content-candidate[data-source="screen"]');
  const slidesPreview = container.querySelector('.re-content-candidate[data-source="slides"]');
  expect(container.querySelectorAll('.re-content-candidate')).toHaveLength(2);
  expect(container.querySelector('.re-content-candidate[data-selected="true"] .re-content-candidate-body').textContent).toContain('video preview');
  audio.currentTime = 25; await act(async () => audio.dispatchEvent(new Event('seeked')));
  expect(container.querySelector('.re-content-candidate[data-selected="true"] .re-content-candidate-body').textContent).toBe('slide preview');
  expect(container.querySelector('.re-content-heading').textContent).toContain('録画に使用：スライド');
  audio.currentTime = 45; await act(async () => audio.dispatchEvent(new Event('seeked')));
  expect(container.querySelector('.re-content-candidate[data-selected="true"] .re-content-candidate-body').textContent).toContain('video preview');
  expect(container.querySelectorAll('.re-content-track button')).toHaveLength(3);
  expect(container.querySelector('.re-content-candidate[data-source="screen"]')).toBe(screenPreview);
  expect(container.querySelector('.re-content-candidate[data-source="slides"]')).toBe(slidesPreview);
});

test('a display override supports undo, draft, raw save, reopen and restoring the original interval', async () => {
  await openContent();
  await time('選択開始', '00:00:20.000'); await time('選択終了', '00:00:40.000');
  const audio = container.querySelector('.re-audio-settings audio'); audio.currentTime = 25;
  await act(async () => audio.dispatchEvent(new Event('seeked')));
  await chooseContent('screen');
  expect(container.querySelector('.re-content-dialog')).toBeNull();
  expect(container.querySelector('.re-content-candidate[data-selected="true"] .re-content-candidate-body').textContent).toContain('video preview');
  expect(container.querySelector('.re-content-heading').textContent).toContain('当時はスライド');
  await click('↶ 元に戻す'); expect(container.querySelector('.re-content-candidate[data-selected="true"] .re-content-candidate-body').textContent).toBe('slide preview');
  await click('↷ やり直す');
  await click('下書きを保存');
  expect(calls.find(c => c.url.endsWith('/draft')).payload.content_overrides).toEqual([{ start_ms: 20000, end_ms: 40000, source: 'screen' }]);
  await click('rawデータへ保存…'); expect(container.querySelector('.re-save-review').textContent).toContain('表示内容の上書き：1区間');
  await click('バックアップを作成して保存');
  expect(button('rawデータへ保存…').disabled).toBe(true);
  await act(async () => Simulate.click(container.querySelector('.re-meeting')));
  expect(container.querySelectorAll('.re-content-edited')).toHaveLength(1);
  await time('選択開始', '00:00:20.000'); await time('選択終了', '00:00:40.000');
  await chooseContent('original');
  expect(container.querySelector('.re-content-edited')).toBeNull();
  expect(button('rawデータへ保存…').disabled).toBe(false);
});

test('unavailable content is disabled for the whole selection and selecting a band never edits raw', async () => {
  await openContent({ content_segments: contentFixture.content_segments.map((s, i) => i === 1 ? { ...s, screen_available: false } : s) });
  await act(async () => Simulate.click(container.querySelectorAll('.re-content-track button')[1]));
  expect(container.querySelector('[aria-label="選択開始"]').value).toBe('00:00:20.000');
  expect(container.querySelector('[aria-label="選択終了"]').value).toBe('00:00:40.000');
  expect(button('rawデータへ保存…').disabled).toBe(true);
  await click('表示内容を変更…');
  expect(container.querySelector('.re-content-dialog input[value="screen"]').disabled).toBe(true);
  expect(container.querySelector('.re-content-dialog').textContent).toContain('表示できる素材がありません');
  expect(calls.some(c => /\/(draft|save)$/.test(c.url))).toBe(false);
});
