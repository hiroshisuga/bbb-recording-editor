import React, { useCallback, useEffect, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { EditorLanguageProvider, languages, useEditorI18n } from './i18n';
import PreviewPanes from './PreviewPanes';
import DetailWaveform from './DetailWaveform';
import RecordingTime, { EditedRuler } from './RecordingTime';
import { recordingClock } from './recordingClock';
import CutChimeControl from './CutChimeControl';
import ChimeGapControls from './ChimeGapControls';
import CutChimeMenu from './CutChimeMenu';
import TimelineContextMenu from './TimelineContextMenu';
import SelectionMarkers, { SelectionOffscreen, validSelection as isValidSelection, releaseCompleteSelection } from './SelectionMarkers';
import VideoPreview from './VideoPreview';
import VideoTrackClip from './VideoTrackClip';
import MissingScreenVideoWarning from './MissingScreenVideoWarning';
import { markMissingScreenVideo, retainedScreenVideoGaps } from './videoAvailability';
import MeetingList from './MeetingList';
import OrphanDeleteDialog from './OrphanDeleteDialog';
import EditorDialog from './EditorDialog';
import ContentControls from './ContentControls';
import ContentPreviews, { previewContentSources } from './ContentPreviews';
import ContentTrack from './ContentTrack';
import { originalContentSegments, applyContentOverrides, contentAt, displayContentSegments } from './contentModel';
import EditorToast from './EditorToast';
import useEditorNotifications from './useEditorNotifications';
import useAudioPreview from './useAudioPreview';
import useTimelineFollow from './useTimelineFollow';
import useTimelineScrollSync from './useTimelineScrollSync';
import TimelineTooltip from './TimelineTooltip';
import useEditorPreferences, { PLAYBACK_RATES, TIMELINE_ZOOMS } from './preferences';
import useExternalVideoTitles from './useExternalVideoTitles';
import { audioAdapter, cutChimeGaps, sameChimeGap, readEditorEdit, retainChimeGaps, externalVideos, formatTime, normalizeRanges, parseTime, presentationRanges, removeRange } from './model';
import './styles.css';

const PREFIX = process.env.REACT_APP_EDITOR_PREFIX || '/recording-editor';
const API = `${PREFIX}/api`;
const reviewDeletion = id => request(`/recordings/${id}/deletion`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(path, data) {
  const response = await fetch(`${API}${path}`, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-BBB-Editor': '1' }, body: JSON.stringify(data),
  });
  const body = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}
const loadExternalVideoTitle = (id, url) => request(`/recordings/${id}/external-video-title`, { url });

function externalEventDescription(event, t) {
  const labels = { start: 'externalPlay', play: 'externalPlay', pause: 'externalPause', stop: 'externalPause',
    seek: 'externalSeek', setPlaybackRate: 'externalRate', playbackRateChange: 'externalRate',
    playerUpdate: 'externalUpdate', presenterReady: 'externalReady' };
  const label = labels[event.type] ? t(labels[event.type]) : event.type || t('externalUpdate');
  const details = [formatTime(event.timestamp * 1000), label];
  const rate = Number.parseFloat(event.rate);
  const position = Number.parseFloat(event.time);
  if (Number.isFinite(rate) && rate > 0) details.push(`${rate}×`);
  if (Number.isFinite(position)) details.push(t('externalPosition', { time: formatTime(position * 1000) }));
  return details.join(' · ');
}

function TimeField({ value, onChange, label, max, onFocus, optional = false }) {
  const { t } = useEditorI18n();
  const [text, setText] = useState(value == null ? '' : formatTime(value));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setText(value == null ? '' : formatTime(value)); setInvalid(false); }, [value]);
  const commit = () => {
    if (optional && !text.trim()) { onChange(null); setText(''); setInvalid(false); return; }
    const parsed = parseTime(text);
    if (parsed === null || parsed > max || onChange(parsed) === false) { setInvalid(true); return; }
    setText(formatTime(parsed)); setInvalid(false);
  };
  return <input className={invalid ? 're-time invalid' : 're-time'} aria-label={label} title={invalid ? t('invalidTime') : t('timeFormat')}
    placeholder={optional ? t('endpointUnset') : undefined} aria-invalid={invalid} value={text} onFocus={onFocus} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

function RecordingEvents({ events, time, seek }) {
  const { t } = useEditorI18n();
  const [open, setOpen] = useState(false);
  return <section className="re-events">
    <h3><button aria-expanded={open} aria-controls="re-event-list" onClick={() => setOpen(value => !value)}>
      <span aria-hidden="true">{open ? '▾' : '▸'}</span> {t('events')}
    </button></h3>
    {open && <div id="re-event-list">{events.filter(e => e.time_ms <= time && e.type !== 'AddTldrawShapeEvent').slice(-30).reverse().map((e, i) => <button key={i} onClick={() => seek(e.time_ms)}><time>{formatTime(e.time_ms)}</time><span>{['SendPublicChatEvent', 'PublicChatEvent'].includes(e.type) ? `${e.name || ''}: ${e.message || ''}` : e.type}</span></button>)}</div>}
  </section>;
}

function Timeline({ recording, videos, videoTitles, edit, change, selection, setSelection, time, playing, seek, peaks, zoom, chimeGaps, onChimeToggle, chimeSettings, busy, clock, detail, contentSegments, showContent }) {
  const { t } = useEditorI18n();
  const ref = useRef(null);
  const scrollRef = useRef(null);
  const tracksRef = useRef(null);
  const shiftSelection = useRef(false);
  const [beepMenu, setBeepMenu] = useState(null);
  const closeBeepMenu = useCallback(() => setBeepMenu(null), []);
  useEffect(closeBeepMenu, [edit.beep_ranges, busy, closeBeepMenu]);
  const openBeepMenu = (event, range, index, keyboard = false) => {
    event.preventDefault(); event.stopPropagation();
    setChimeMenu(null);
    const anchor = event.currentTarget, bounds = anchor.getBoundingClientRect();
    setBeepMenu({ anchor, range, index, x: keyboard ? bounds.left : event.clientX, y: keyboard ? bounds.bottom : event.clientY });
  };
  const [chimeMenu, setChimeMenu] = useState(null);
  const closeChimeMenu = useCallback(() => setChimeMenu(null), []);
  useEffect(closeChimeMenu, [chimeGaps, busy, closeChimeMenu]);
  const [view, setView] = useState({ start: 0, end: recording.duration_ms });
  const [trackWidth, setTrackWidth] = useState(650);
  useLayoutEffect(() => {
    const scroll = scrollRef.current, timeline = ref.current;
    const measure = () => {
      const width = timeline.offsetWidth;
      setTrackWidth(width || 650);
      const start = width ? scroll.scrollLeft / width * recording.duration_ms : 0;
      const end = width ? Math.min(recording.duration_ms, (scroll.scrollLeft + scroll.clientWidth) / width * recording.duration_ms) : recording.duration_ms;
      setView(previous => previous.start === start && previous.end === end ? previous : { start, end });
    };
    measure(); scroll.addEventListener('scroll', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(scroll); observer?.observe(timeline);
    return () => { scroll.removeEventListener('scroll', measure); observer?.disconnect(); };
  }, [recording.id, recording.duration_ms, zoom]);
  const duration = recording.duration_ms || 1;
  const presentations = useMemo(() => presentationRanges(recording.events, duration), [recording.events, duration]);
  const mediaTracks = useMemo(() => ['video', 'deskshare'].map(kind => ({ kind, assets: recording.assets.filter(asset => asset.kind === kind) }))
    .filter(track => track.assets.length), [recording.assets]);
  const follow = useTimelineFollow(scrollRef, ref, { time, duration, playing, zoom, recordingId: recording.id });
  useTimelineScrollSync(scrollRef, tracksRef, zoom);
  const pct = ms => `${ms / duration * 100}%`;
  const position = e => {
    const bounds = ref.current.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(duration, (e.clientX - bounds.left) / bounds.width * duration)));
  };
  const selectFromPlayhead = e => {
    if (!e.currentTarget.contains(e.target)) return; // Ignore portal menus.
    shiftSelection.current = e.button === 0 && !e.ctrlKey && e.shiftKey && !e.target.closest('.re-handle,.re-chime-toggle,.re-keep-chime-controls');
    if (!shiftSelection.current) return;
    e.preventDefault(); e.stopPropagation();
    const anchor = Math.round(time);
    const end = position(e);
    setSelection({ start_ms: Math.min(anchor, end), end_ms: Math.max(anchor, end) });
  };
  const suppressShiftClick = e => {
    if (!e.currentTarget.contains(e.target)) return;
    if (!shiftSelection.current) return;
    shiftSelection.current = false;
    if (e.detail === 0) return; // Keep keyboard activation of timeline buttons.
    e.preventDefault(); e.stopPropagation();
  };
  const select = e => {
    if (!e.currentTarget.contains(e.target)) return;
    if (e.button !== 0 || e.ctrlKey) return;
    const start = position(e);
    const startX = e.clientX;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    // Release only the nearer endpoint of a completed range on click.
    // Preserve incomplete endpoints; a real drag replaces the range.
    let dragged = false;
    const move = next => {
      if (!dragged && Math.abs(next.clientX - startX) < 4) return;
      dragged = true;
      const end = position(next);
      setSelection({ start_ms: Math.min(start, end), end_ms: Math.max(start, end) });
    };
    const cleanup = () => {
      target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', cleanup);
    };
    const up = next => {
      move(next);
      const clicked = position(next);
      if (!dragged && isValidSelection(selection)) setSelection(current => releaseCompleteSelection(current, clicked));
      seek(clicked); cleanup();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up, { once: true });
    target.addEventListener('pointercancel', cleanup, { once: true });
  };
  const handle = (e, kind, index, edge) => {
    e.stopPropagation();
    if (e.button !== 0 || e.ctrlKey || e.isPrimary === false) return;
    e.preventDefault();
    const range = edit[kind][index];
    const move = next => {
      const value = position(next);
      const updated = { ...range, [edge]: edge === 'start_ms' ? Math.min(value, range.end_ms - 1) : Math.max(value, range.start_ms + 1) };
      setSelection(updated);
    };
    const up = next => {
      const value = position(next);
      const updated = { ...range, [edge]: edge === 'start_ms' ? Math.min(value, range.end_ms - 1) : Math.max(value, range.start_ms + 1) };
      change(kind, edit[kind].map((r, i) => i === index ? updated : r));
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true });
  };
  const selectedChime = gap => !!gap && edit.cut_chime_gaps.some(item => sameChimeGap(item, gap));
  const rangeHandle = (kind, label, r, i, edge) => {
    const start = edge === 'start_ms';
    const gap = kind === 'record_ranges' ? chimeGaps.find(item => item[start ? 'end_ms' : 'start_ms'] === r[edge]) : null;
    const enabled = selectedChime(gap);
    const description = t(start ? 'dragStart' : 'dragEnd', { label, number: i + 1 });
    const openMenu = (event, keyboard = false) => {
      event.preventDefault(); event.stopPropagation();
      const anchor = event.currentTarget, bounds = anchor.getBoundingClientRect();
      setBeepMenu(null);
      setChimeMenu({ anchor, gap, x: keyboard ? bounds.left : event.clientX, y: keyboard ? bounds.bottom : event.clientY });
    };
    return <button className={`re-handle ${start ? 'left' : 'right'}${enabled ? ' re-handle--chime' : ''}`} aria-label={description}
      data-tooltip={kind === 'record_ranges' ? `${description}\n${t('cutChimeHandleHint')}\n${t(enabled ? 'cutChimeOn' : 'cutChimeOff')}` : description}
      aria-haspopup={kind === 'record_ranges' ? 'menu' : undefined}
      onPointerDown={e => handle(e, kind, i, edge)} onClick={e => e.stopPropagation()}
      onContextMenu={kind === 'record_ranges' ? e => openMenu(e) : undefined}
      onKeyDown={e => { if (kind === 'record_ranges' && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) openMenu(e, true); }} />;
  };
  const rangeTrack = (kind, label) => <div className={`re-track ${kind}${kind === 'record_ranges' && chimeGaps.length ? ' re-has-cuts' : ''}`}>
    {kind === 'record_ranges' ? <div className="re-recording-track-heading"><span className="re-track-label">{label}</span>{chimeSettings}</div>
      : <span className="re-track-label">{label}</span>}
    {edit[kind].map((r, i) => <div className="re-bar" key={i} style={{ left: pct(r.start_ms), width: pct(r.end_ms - r.start_ms) }} onPointerDown={e => e.stopPropagation()} onClick={() => setSelection(r)}
      role={kind === 'beep_ranges' ? 'group' : undefined} tabIndex={kind === 'beep_ranges' ? 0 : undefined}
      aria-label={kind === 'beep_ranges' ? t('beepRibbonLabel', { number: i + 1, start: formatTime(r.start_ms), end: formatTime(r.end_ms) }) : undefined}
      aria-haspopup={kind === 'beep_ranges' ? 'menu' : undefined}
      onContextMenu={kind === 'beep_ranges' ? event => openBeepMenu(event, r, i) : undefined}
      onKeyDown={kind === 'beep_ranges' ? event => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openBeepMenu(event, r, i, true);
        else if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopPropagation(); setSelection(r); }
      } : undefined}
      data-tooltip={`${formatTime(r.start_ms)} – ${formatTime(r.end_ms)}${kind === 'beep_ranges' ? `\n${t('beepMenuHint')}` : ''}`}>
      {rangeHandle(kind, label, r, i, 'start_ms')}<span>{i + 1}</span>{rangeHandle(kind, label, r, i, 'end_ms')}
    </div>)}
    {kind === 'record_ranges' && <ChimeGapControls gaps={chimeGaps} selected={edit.cut_chime_gaps} duration={duration} width={trackWidth} busy={busy} onToggle={onChimeToggle} />}
  </div>;
  const pointerHandlers = {
    onPointerDownCapture: selectFromPlayhead, onClickCapture: suppressShiftClick,
    onPointerCancelCapture: () => { shiftSelection.current = false; }, onPointerDown: select,
  };
  const navigationHandlers = {
    onPointerDownCapture: event => { if (event.currentTarget.contains(event.target)) follow.onPointerDownCapture(event); },
    onWheelCapture: event => { if (event.currentTarget.contains(event.target)) follow.onWheelCapture(event); },
    onKeyDownCapture: event => { if (event.currentTarget.contains(event.target)) follow.onKeyDownCapture(event); },
  };
  const overlays = <>
    {isValidSelection(selection) && <div className="re-selection-overlay" style={{ left: pct(selection.start_ms), width: pct(selection.end_ms - selection.start_ms) }} />}
    <div className="re-playhead" style={{ left: pct(time) }} />
  </>;
  return <><div className="re-audio-waveforms">
    <div className="re-timeline-scroll" ref={scrollRef} {...navigationHandlers} onScroll={follow.onScroll}>
      <div className="re-timeline" ref={ref} style={{ width: `${zoom * 100}%` }} {...pointerHandlers}>
    <div className="re-ruler" aria-label={t('sourceClock')}>{Array.from({ length: 11 }, (_, i) => <span key={i} style={{ left: `${i * 10}%` }}>{formatTime(duration * i / 10).slice(0, 8)}</span>)}</div>
    <EditedRuler clock={clock} positions={Array.from({ length: 11 }, (_, i) => duration * i / 10)} overview />
    <div className="re-wave"><span className="re-track-label">{t('meetingAudio')}</span><svg viewBox="0 0 2048 64" preserveAspectRatio="none" aria-label={t('waveform')}>
      {(peaks || []).map((p, i) => <line key={i} x1={i} x2={i} y1={32 - Math.min(1, p) * 30} y2={32 + Math.min(1, p) * 30} />)}
    </svg>{!peaks && <span className="re-wave-pending">{t('wavePending')}</span>}</div>
    <div className="re-edit-tracks">
      {rangeTrack('record_ranges', t('keep'))}
      {rangeTrack('beep_ranges', t('beep'))}
    </div>
    {overlays}<SelectionMarkers selection={selection} start={0} end={duration} />
    </div></div>
    {detail}
    <SelectionOffscreen selection={selection} start={view.start} end={view.end} onShow={follow.showTime} />
  </div>
  <div className="re-track-scroll" ref={tracksRef} {...navigationHandlers}>
    <div className="re-track-timeline" style={{ width: `${zoom * 100}%` }} {...pointerHandlers}>
    {showContent && <ContentTrack segments={contentSegments} duration={duration} setSelection={setSelection} seek={seek} />}
    {mediaTracks.map(({ kind, assets }) => <div className={`re-track ${kind}`} key={kind}><span className="re-track-label">{kind === 'video' ? t('camera') : t('screen')}</span>
      {assets.map(asset => <VideoTrackClip key={asset.id} asset={asset} duration={duration} seek={seek} />)}
    </div>)}
    <div className="re-track re-slide-track"><span className="re-track-label">{t('slides')}</span>
      {presentations.map((presentation, i) => {
        const title = presentation.filename || presentation.presentation || t('slides');
        const defaultClass = presentation.filename?.toLowerCase() === 'default.pdf' ? ' re-default-presentation' : '';
        const description = `${title}\n${formatTime(presentation.start_ms)} – ${formatTime(presentation.end_ms)}`;
        return <React.Fragment key={i}>
          <button className={`re-presentation-ribbon${defaultClass}`} style={{ left: pct(presentation.start_ms), width: pct(presentation.end_ms - presentation.start_ms) }}
            data-tooltip={description} aria-label={description} onPointerDown={e => e.stopPropagation()} onClick={() => seek(presentation.start_ms)}>{title}</button>
          {presentation.events.filter(event => event.time_ms < presentation.end_ms).map((event, j) => {
            const label = event.type === 'GotoSlideEvent' ? t('slide', { page: event.page }) : t('slideCamera');
            const details = `${formatTime(event.time_ms)} · ${label}`;
            return <button key={j} className={`re-event-marker re-presentation-marker${defaultClass}`} style={{ left: pct(event.time_ms) }} data-tooltip={details}
              aria-label={details} onPointerDown={e => e.stopPropagation()} onClick={() => seek(event.time_ms)} />;
          })}
        </React.Fragment>;
      })}
    </div>
    {videos.some(video => video.clear > video.timestamp) && <div className="re-track re-external-track"><span className="re-track-label">{t('externalVideos')}</span>
      {videos.filter(video => video.clear > video.timestamp).map((video, i) => {
        const title = video.title?.trim() || videoTitles[video.url] || video.url || t('externalVideos');
        const description = `${title}\n${formatTime(video.timestamp * 1000)} – ${formatTime(video.clear * 1000)}`;
        return <React.Fragment key={i}>
          <button className="re-external-ribbon" style={{ left: pct(video.timestamp * 1000), width: pct((video.clear - video.timestamp) * 1000) }}
            data-tooltip={description} aria-label={description} onPointerDown={e => e.stopPropagation()} onClick={() => seek(video.timestamp * 1000)}>{title}</button>
          {video.events.filter(event => event.timestamp > video.timestamp && event.timestamp < video.clear).map((event, j) => <button key={j}
            className="re-event-marker re-external-marker" style={{ left: pct(event.timestamp * 1000) }} data-tooltip={externalEventDescription(event, t)}
            aria-label={externalEventDescription(event, t)} onPointerDown={e => e.stopPropagation()} onClick={() => seek(event.timestamp * 1000)} />)}
        </React.Fragment>;
      })}
    </div>}
    {overlays}
    <div className="re-track-endpoints" aria-hidden="true">{['start_ms', 'end_ms'].map(edge => Number.isFinite(selection[edge]) && <span key={edge} className={`re-track-endpoint re-track-${edge}`} style={{ left: pct(selection[edge]) }} />)}</div>
  </div></div>
  <TimelineTooltip key={recording.id} targetRef={scrollRef} />
  <TimelineTooltip key={`${recording.id}:tracks`} targetRef={tracksRef} />
    {beepMenu && <TimelineContextMenu context={beepMenu} className="re-beep-menu" label={t('beepRanges')}
      actionLabel={t('deleteBeep')} disabled={busy} onClose={closeBeepMenu}
      onAction={() => change('beep_ranges', edit.beep_ranges.filter((_, index) => index !== beepMenu.index))}>
      <p>{formatTime(beepMenu.range.start_ms)} → {formatTime(beepMenu.range.end_ms)}</p>
    </TimelineContextMenu>}
    {chimeMenu && <CutChimeMenu context={chimeMenu} enabled={selectedChime(chimeMenu.gap)} busy={busy} onToggle={onChimeToggle} onClose={closeChimeMenu} />}</>;
}

export default function RecordingEditor() {
  return <EditorLanguageProvider><Editor /></EditorLanguageProvider>;
}

function Editor() {
  const { locale, setLocale, t, diagnostic, message: displayMessage } = useEditorI18n();
  const [meetings, setMeetings] = useState([]);
  const [deleteMeeting, setDeleteMeeting] = useState(null);
  const [recording, setRecording] = useState(null);
  const [edit, setEdit] = useState({ record_ranges: [], beep_ranges: [], content_overrides: [], cut_chime_gaps: [], cut_chime_sound: 'a' });
  const [history, setHistory] = useState({ past: [], future: [] });
  const [selection, setSelection] = useState({ start_ms: null, end_ms: null });
  const [time, setTime] = useState(0);
  const [seekVersion, setSeekVersion] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [preferences, updatePreferences] = useEditorPreferences();
  const { rate, volume, muted, lastVolume, zoom, beepPreview, detailWaveOpen, detailWaveSpan, previewSplit, skipChimeConfirm } = preferences;
  const [audio, setAudio] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');
  const { entries: notifications, toast, error, unresolvedErrors, setMessage, setError, resolveError, clear: clearNotifications, dismiss: dismissToast } = useEditorNotifications();
  const [statusOpen, setStatusOpen] = useState(false);
  const [visibilityAcknowledged, setVisibilityAcknowledged] = useState(new Set());
  const [review, setReview] = useState(false);
  const [rebuildReview, setRebuildReview] = useState(false);
  const [resetReview, setResetReview] = useState(false);
  const duration = recording?.duration_ms || 0;
  const chimeGaps = useMemo(() => cutChimeGaps(edit.record_ranges, duration), [edit.record_ranges, duration]);
  const clock = useMemo(() => recordingClock(edit.record_ranges, edit.cut_chime_gaps, duration), [edit.record_ranges, edit.cut_chime_gaps, duration]);
  const savedEdit = useMemo(() => recording ? readEditorEdit(recording) : null, [recording]);
  const dirty = recording && JSON.stringify(edit) !== JSON.stringify(savedEdit);
  const rebuildPending = ['requesting', 'requested'].includes(recording?.rebuild?.status);
  const rebuilding = rebuildPending || recording?.rebuild?.processing;
  const needsRangeSave = recording?.record_ranges_persisted === false;
  const canSaveRaw = edit.record_ranges.length > 0 && (dirty || needsRangeSave);
  const rebuildBlock = busy ? t('working') : !recording?.rebuild?.available ? t('rebuildSetup')
    : rebuilding ? t('rebuildBlockedProcessing') : !edit.record_ranges.length ? t('needRange') : dirty ? t('saveBeforeRebuild')
      : needsRangeSave ? t('saveCandidateRanges') : '';
  const visibilityKey = recording ? `${recording.id}:${recording.rebuild?.request_id || recording.rebuild?.revision || recording.revision}` : '';
  const visibilityCheck = recording?.rebuild?.status === 'completed' && !rebuilding && !visibilityAcknowledged.has(visibilityKey);
  const rebuildFailed = ['failed', 'command_failed'].includes(recording?.rebuild?.status);
  const separateErrors = unresolvedErrors.filter(item => !(item.message.id === 'rebuildFailed' && rebuildFailed));
  const attentionCount = recording ? recording.warnings.length + separateErrors.length + Number(visibilityCheck)
    + Number(rebuildFailed) + Number(recording.rebuild?.title_restore === 'failed') : unresolvedErrors.length;
  const playbackLabel = rebuilding ? 'processing' : recording?.playback_sync === 'needs_rebuild' ? 'playbackNotReflected'
    : recording?.playback_sync === 'reflected' ? 'playbackReflected' : 'playbackUnknown';
  const videos = useMemo(() => recording ? externalVideos(recording.events, duration) : [], [recording, duration]);
  const videoTitles = useExternalVideoTitles(videos, recording?.id, loadExternalVideoTitle);
  const originalContent = useMemo(() => recording ? originalContentSegments(recording) : [], [recording]);
  const contentSegments = useMemo(() => applyContentOverrides(originalContent, edit.content_overrides), [originalContent, edit.content_overrides]);
  const contentBand = useMemo(() => displayContentSegments(markMissingScreenVideo(contentSegments, recording?.assets || [])), [contentSegments, recording]);
  const missingScreenRanges = useMemo(() => retainedScreenVideoGaps(recording?.assets || [], clock.ranges, duration), [recording, clock, duration]);
  const currentContent = contentAt(contentSegments, time);
  const primary = useMemo(() => audio ? audioAdapter(audio, duration) : null, [audio, duration]);
  const getPrimary = useCallback(() => primary, [primary]);
  useEffect(() => {
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
    audio.playbackRate = rate;
  }, [audio, volume, muted, rate]);
  useAudioPreview(audio, edit.beep_ranges, beepPreview);
  const silent = muted || volume === 0;
  const changeVolume = event => {
    const value = Number(event.target.value) / 100;
    updatePreferences({ volume: value, muted: false, lastVolume: value > 0 ? value : lastVolume });
  };
  const toggleMute = () => {
    updatePreferences({ muted: !silent, volume: silent && volume === 0 ? lastVolume : volume });
  };

  const refreshList = useCallback(async () => {
    try { setMeetings(await request('/recordings')); resolveError('list'); } catch (e) { setError(e.message, 'list'); }
  }, [setError, resolveError]);
  useEffect(() => { refreshList(); }, [refreshList]);
  useEffect(() => {
    if (!rebuilding) return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const result = await request(`/recordings/${recording.id}/rebuild`);
        if (cancelled) return;
        if (result.status === 'completed') {
          const data = await request(`/recordings/${recording.id}`);
          if (cancelled) return;
          setRecording(data);
        } else setRecording(current => ({ ...current, rebuild: result }));
        if (result.status === 'completed') { resolveError('rebuild'); setMessage({ id: 'rebuildCompleted' }); }
        if (['failed', 'command_failed'].includes(result.status)) setError({ id: 'rebuildFailed' }, 'rebuild');
        await refreshList();
      } catch (e) { if (!cancelled) setError(e.message, 'rebuild'); }
    }, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [rebuilding, recording?.id, refreshList, setMessage, setError, resolveError]);
  useEffect(() => {
    if (!audio) return undefined;
    const tick = () => { setTime(Math.min(duration, audio.currentTime * 1000)); setPlaying(!audio.paused && !audio.ended); };
    const timer = setInterval(tick, 100);
    ['play', 'pause', 'seeking', 'seeked', 'ended'].forEach(name => audio.addEventListener(name, tick));
    return () => { clearInterval(timer); ['play', 'pause', 'seeking', 'seeked', 'ended'].forEach(name => audio.removeEventListener(name, tick)); };
  }, [audio, duration]);

  const seek = useCallback(value => {
    const position = Math.max(0, Math.min(duration, value));
    if (audio) audio.currentTime = position / 1000;
    setTime(position);
    setSeekVersion(version => version + 1);
  }, [audio, duration]);
  const replaceEdit = useCallback(next => {
    if (busy) return;
    next = { ...next, cut_chime_gaps: retainChimeGaps(next.record_ranges, next.cut_chime_gaps || [], duration) };
    setHistory(h => ({ past: [...h.past, edit].slice(-100), future: [] }));
    setEdit(next); setReview(false); setRebuildReview(false); setResetReview(false); setMessage('');
  }, [edit, busy, duration, setMessage]);
  const change = (kind, ranges) => replaceEdit({ ...edit, [kind]: normalizeRanges(ranges, duration) });
  const undo = useCallback(() => {
    if (!history.past.length) return;
    setEdit(history.past[history.past.length - 1]);
    setHistory({ past: history.past.slice(0, -1), future: [edit, ...history.future] }); setReview(false); setRebuildReview(false); setResetReview(false);
  }, [edit, history]);
  const redo = () => {
    if (!history.future.length) return;
    setEdit(history.future[0]); setHistory({ past: [...history.past, edit], future: history.future.slice(1) }); setReview(false); setRebuildReview(false); setResetReview(false);
  };
  useEffect(() => {
    const key = e => {
      if (e.target.closest('dialog') || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'AUDIO', 'VIDEO'].includes(e.target.tagName) || busy) return;
      if (e.code === 'Space' && audio) { e.preventDefault(); if (audio.paused) audio.play().catch(err => setError(err.message, 'audio')); else audio.pause(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [audio, busy, undo, setError]);

  const runJob = useCallback(async (path, payload) => {
    let job = await request(path, payload);
    while (!['done', 'failed'].includes(job.status)) {
      setBusy(job.message || { id: 'working' }); await sleep(700); job = await request(`/jobs/${job.id}`);
    }
    if (job.status === 'failed') throw new Error(job.message);
    return job.result;
  }, []);
  const open = useCallback(async id => {
    setBusy({ id: 'loadingMedia' }); setError(''); setMessage(''); setReview(false); setRebuildReview(false); setResetReview(false);
    clearNotifications(); setStatusOpen(false);
    audio?.pause(); setRecording(null); setPreview(null); setTime(0); setPlaying(false);
    try {
      const data = await request(`/recordings/${id}`);
      setRecording(data);
      setEdit(readEditorEdit(data));
      setHistory({ past: [], future: [] }); setSelection({ start_ms: null, end_ms: null });
      const generated = await runJob(`/recordings/${id}/preview`, {});
      setPreview(generated);
      if (generated.cache_reused) setMessage({ id: 'previewReused' });
    } catch (e) { setError(e.message, 'preview'); } finally { setBusy(''); }
  }, [audio, runJob, clearNotifications, setError, setMessage]);
  const draft = async () => {
    setBusy({ id: 'savingDraft' }); setError('', 'draft');
    try { await request(`/recordings/${recording.id}/draft`, { ...edit, cut_chime: edit.cut_chime_gaps.length > 0, revision: recording.revision }); resolveError('draft'); setMessage({ id: 'draftSaved' }); }
    catch (e) { setError(e.message, 'draft'); } finally { setBusy(''); }
  };
  const save = async () => {
    if (rebuilding || busy || !canSaveRaw) return;
    setBusy({ id: 'savingRaw' }); setError('', 'save'); audio?.pause();
    try {
      const result = await runJob(`/recordings/${recording.id}/save`, { ...edit, cut_chime: edit.cut_chime_gaps.length > 0, revision: recording.revision });
      const data = await request(`/recordings/${recording.id}`);
      setRecording(data); setEdit(readEditorEdit(data));
      setHistory({ past: [], future: [] }); setReview(false);
      resolveError('save');
      setMessage({ id: 'rawSaved', values: { backup: result.xml_backup } });
      await refreshList();
    } catch (e) { setError(e.message, 'save'); } finally { setBusy(''); }
  };
  const rebuild = async () => {
    if (rebuildBlock) return;
    setBusy({ id: 'requestingRebuild' }); setError('', 'rebuild'); audio?.pause();
    try {
      const result = await runJob(`/recordings/${recording.id}/rebuild`, { revision: recording.revision, confirmed: true });
      setVisibilityAcknowledged(current => { const next = new Set(current); next.delete(visibilityKey); return next; });
      setRecording(current => ({ ...current, rebuild: result })); setRebuildReview(false);
      resolveError('rebuild');
      setMessage({ id: result.status === 'completed' ? 'rebuildCompleted' : 'rebuildRequested' });
      await refreshList();
    } catch (e) { setError(e.message, 'rebuild'); } finally { setBusy(''); }
  };
  const reset = async () => {
    if (rebuilding || busy || !recording.reset?.available) return;
    const id = recording.id;
    setBusy({ id: 'resetting' }); setError('', 'reset'); setMessage(''); audio?.pause();
    try {
      await runJob(`/recordings/${id}/reset`, { revision: recording.revision, confirmed: true });
      setPreview(null); setTime(0); setPlaying(false);
      const data = await request(`/recordings/${id}`);
      setRecording(data); setEdit(readEditorEdit(data));
      setHistory({ past: [], future: [] }); setSelection({ start_ms: null, end_ms: null });
      setReview(false); setRebuildReview(false); setResetReview(false);
      setPreview(await runJob(`/recordings/${id}/preview`, {}));
      resolveError('reset');
      setMessage({ id: data.record_ranges_persisted === false ? 'resetUnmarkedCompleted' : 'resetCompleted' }); await refreshList();
    } catch (e) { setError(e.message, 'reset'); } finally { setBusy(''); }
  };
  const activeAssets = recording?.assets.filter(a => a.has_video && !a.error && a.start_ms <= time && time < a.end_ms) || [];
  const screen = activeAssets.find(a => a.kind === 'deskshare');
  const [hasCameras, hasContent] = useMemo(() => [recording?.assets.some(a => a.kind === 'video'),
    recording && (recording.slides.length > 0 || recording.assets.some(a => a.kind === 'deskshare')
      || videos.some(video => video.clear > video.timestamp)
      || recording.events.some(event => ['SharePresentationEvent', 'GotoSlideEvent', 'AddTldrawShapeEvent'].includes(event.type)))], [recording, videos]);
  const external = videos.find(v => v.timestamp * 1000 <= time && time < v.clear * 1000);
  const previewSources = recording ? previewContentSources(recording, currentContent, screen, external) : [];
  const validSelection = isValidSelection(selection);
  const selectionMessage = selection.start_ms == null ? selection.end_ms == null ? 'selectionNeither' : 'selectionNeedStart'
    : selection.end_ms == null ? 'selectionNeedEnd' : selection.start_ms === selection.end_ms ? 'selectionEqual'
      : selection.start_ms > selection.end_ms ? 'selectionReversed' : 'selectionReady';

  return <div className="recording-editor">
    {deleteMeeting && <OrphanDeleteDialog key={deleteMeeting.id} meeting={deleteMeeting} review={reviewDeletion} remove={async (id, data) => {
      setBusy({ id: 'working' });
      try { return await runJob(`/recordings/${id}/deletion`, data); } finally { setBusy(''); }
    }} onClose={() => setDeleteMeeting(null)} onDeleted={id => {
      setDeleteMeeting(null); setMeetings(items => items.filter(item => item.id !== id));
      if (recording?.id === id) { audio?.pause(); setRecording(null); setPreview(null); }
      clearNotifications(); setStatusOpen(false); setMessage({ id: 'deleteCompleted' }); refreshList();
    }} />}
    <EditorToast busy={busy} toast={toast} dismiss={dismissToast} onDetails={() => setStatusOpen(true)} />
    {statusOpen && <EditorDialog className="re-state-dialog" title={t('statusNotifications')} onClose={() => setStatusOpen(false)}>
      {busy && <p role="status">◌ {displayMessage(busy)}</p>}
      {recording && <>
        <h3>{recording.name || recording.id}</h3>
        <section><h3>{t('currentState')}</h3><p>{dirty ? t('unsaved') : needsRangeSave ? t('candidateRanges') : t('rawAlreadySaved')}</p>
          {rebuilding ? <p>{t(rebuildPending ? 'rebuildRequested' : 'rebuildBlockedProcessing')}</p>
            : recording.playback_sync === 'needs_rebuild' ? <p>{t(recording.last_operation === 'reset' ? needsRangeSave ? 'resetUnmarkedCompleted' : 'resetNeedsRebuild' : 'rawNeedsRebuild')}</p>
            : <p>{t(recording.playback_sync === 'reflected' ? 'rawReflected' : 'playbackUnknown')}</p>}
          {rebuildBlock && <details className="re-block-reason" open><summary>{t('rebuildWhy')}</summary><p id="re-rebuild-reason">{rebuildBlock}</p>
            {!recording.rebuild?.available && <details><summary>{t('rebuildSetupDetails')}</summary><p>{t('rebuildInstallHint')}</p><code>sudo bash editor/deploy/install-rebuild-helper.sh</code></details>}</details>}
        </section>
        {recording.draft?.revision === recording.revision && <section className="re-draft"><h3>{t('draftAvailable')}</h3>
          <button disabled={!!busy} onClick={() => { replaceEdit(readEditorEdit({ ...recording.draft, original_record_ranges: recording.original_record_ranges }, duration)); setStatusOpen(false); }}>{t('loadDraft')}</button></section>}
        {(recording.warnings.length > 0 || visibilityCheck || ['failed', 'command_failed'].includes(recording.rebuild?.status) || recording.rebuild?.title_restore === 'failed') && <section className="re-status-attention"><h3>{t('attentionRequired')}</h3>
          {recording.warnings.length > 0 && <details className="re-warnings" open><summary>{t('warnings', { count: recording.warnings.length })}</summary>{recording.warnings.map((w, i) => <p key={i}>{diagnostic(w)}</p>)}</details>}
          {['failed', 'command_failed'].includes(recording.rebuild?.status) && <p className="re-error" role="alert">{t('rebuildFailed')}</p>}
          {recording.rebuild?.title_restore === 'failed' && <p className="re-error" role="alert">{t('rebuildTitleFailed')}</p>}
          {visibilityCheck && <div className="re-warnings re-visibility-check"><p>{t('rebuildVisibilityCheck')}</p>
            {recording.published_url && <a href={recording.published_url} target="_blank" rel="noreferrer">{t('publishedLink')}</a>}
            <button onClick={() => setVisibilityAcknowledged(current => new Set(current).add(visibilityKey))}>{t('visibilityChecked')}</button></div>}
        </section>}
      </>}
      {separateErrors.map(item => <div key={item.source} className="re-error"><p role="alert">{displayMessage(item.message)}</p><button onClick={() => resolveError(item.source)}>{t('errorReviewed')}</button></div>)}
      <section className="re-notification-history"><h3>{t('recentNotifications')}</h3>
        {!notifications.length ? <p className="re-muted">{t('noNotifications')}</p> : <ol>{[...notifications].reverse().map(item => <li key={item.id} className={`re-history-${item.kind}`}>{displayMessage(item.message)}</li>)}</ol>}
      </section>
      {recording && <section className="re-status-reset"><button disabled={!!busy || rebuilding || !recording.reset?.available} onClick={() => { setStatusOpen(false); setResetReview(true); setReview(false); setRebuildReview(false); }}>{t('resetOriginal')}</button>
        {!recording.reset?.available && <p className="re-muted">{t('resetUnavailable')}</p>}</section>}
    </EditorDialog>}
    <header className="re-header"><div><span className="re-brand">BigBlueButton</span><strong>{t('title')}</strong></div>
      <div className="re-header-actions"><label className="re-language">{t('language')} <select aria-label={t('language')} value={locale} onChange={e => setLocale(e.target.value)}>{languages.map(language => <option key={language.code} value={language.code}>{language.label}</option>)}</select></label><button className={`re-status-toggle${attentionCount ? ' re-needs-attention' : ''}`} aria-haspopup="dialog" onClick={() => setStatusOpen(true)}>{t('statusNotifications')}{attentionCount > 0 && <span className="re-attention-count">{attentionCount}</span>}</button>{(busy || rebuilding) && <span className="re-working-compact" role="status">◌ {t('working')}</span>}{recording && <><span className="re-dirty">{dirty ? t('unsaved') : needsRangeSave ? t('candidateRanges') : t('saved')} · {t(playbackLabel)}</span><button disabled={!!busy} onClick={draft}>{t('saveDraft')}</button><button className="re-primary" disabled={!!busy || rebuilding || !canSaveRaw} title={!edit.record_ranges.length ? t('needRange') : !canSaveRaw ? t('rawAlreadySaved') : ''} onClick={() => { setStatusOpen(false); setReview(true); setRebuildReview(false); setResetReview(false); }}>{t('saveRaw')}</button><button disabled={!!rebuildBlock} title={rebuildBlock} onClick={() => { setStatusOpen(false); setRebuildReview(true); setReview(false); setResetReview(false); }}>{t('rebuildRecording')}</button>{rebuildBlock && <button className="re-action-help" aria-label={t('rebuildWhy')} onClick={() => setStatusOpen(true)}>ⓘ</button>}</>}</div>
    </header>
    <div className="re-shell"><MeetingList meetings={meetings} selectedId={recording?.id} busy={busy} dirty={dirty} onRefresh={refreshList} onOpen={open} onDelete={setDeleteMeeting} /><main className="re-main">
      {!recording ? <div className="re-welcome"><h1>{t('welcomeTitle')}</h1><p>{t('welcomeSelect')}</p><p>{t('welcomeEdit')}</p><p>{t('manualRebuild')}</p></div> : <>
        <div className="re-title"><div><h1>{recording.name || recording.id}</h1>{recording.meeting_name && recording.meeting_name !== recording.name && <div className="re-title-room"><small>{t('roomName')}: {recording.meeting_name}</small></div>}<small>{recording.id} · {t('wholeMeeting', { time: formatTime(duration) })}</small></div>{recording.published_url && <a href={recording.published_url} target="_blank" rel="noreferrer">{t('publishedLink')}</a>}</div>
        {resetReview && <EditorDialog className="re-review re-reset-review" title={t('resetReviewTitle')} onClose={() => setResetReview(false)}><p>{t('resetReviewDetails')}</p><p className="re-warnings">{t('resetWarning')}</p><p>{t('resetPublished')}</p>
          <button disabled={!!busy || rebuilding} onClick={reset}>{t('confirmReset')}</button>{error && <p className="re-error" role="alert">{displayMessage(error)}</p>}
        </EditorDialog>}
        {rebuildReview && <EditorDialog className="re-review re-rebuild-review" title={t('rebuildReviewTitle')} onClose={() => setRebuildReview(false)}><p>{t('rebuildReviewDetails')}</p><p className="re-warnings">{t('rebuildWarning')}</p><p className="re-warnings">{t('rebuildPublishedWarning')}</p>{recording.recording_title && <p>{t('rebuildKeepTitle', { title: recording.recording_title })}</p>}
          <MissingScreenVideoWarning ranges={missingScreenRanges} />
          <button className="re-primary" disabled={!!rebuildBlock} onClick={rebuild}>{t('confirmRebuild')}</button>{error && <p className="re-error" role="alert">{displayMessage(error)}</p>}
        </EditorDialog>}
        {review && <EditorDialog className="re-review re-save-review" title={t('reviewTitle')} onClose={() => setReview(false)}><p>{t('reviewCounts', { record: edit.record_ranges.length, beep: edit.beep_ranges.length })}</p><p>{t('reviewDetails')}</p>{edit.content_overrides.length > 0 && <p>{t('contentSaveReview', { count: edit.content_overrides.length })}</p>}
          <MissingScreenVideoWarning ranges={missingScreenRanges} />
          {edit.cut_chime_gaps.length > 0 && <><p>{t('cutChimeSound')}: {t(`cutChimeSound_${edit.cut_chime_sound}`)}</p><p className="re-warnings">{t('cutChimeWarning')}</p></>}
          {edit.beep_ranges.length > 0 && <p className="re-warnings">{t('reviewAudioWarning')}</p>}
          {recording.beep_ranges.length > 0 && !edit.beep_ranges.length && <p>{t('reviewAudioRestore')}</p>}
          {!edit.record_ranges.length && <p className="re-warnings">{t('needRange')}</p>}
          <button className="re-primary" disabled={!!busy || rebuilding || !canSaveRaw || !edit.record_ranges.length} onClick={save}>{t('confirmSave')}</button><small>{t('noRebuild')}</small>{error && <p className="re-error" role="alert">{displayMessage(error)}</p>}
        </EditorDialog>}
        <PreviewPanes comparison={previewSources.length > 1} ratio={previewSplit} onChange={value => updatePreferences({ previewSplit: value })}
          content={hasContent ? <div className="re-content-view"><ContentControls recording={recording} original={originalContent} current={currentContent} overrides={edit.content_overrides} selection={selection} busy={!!busy || rebuilding} onChange={value => replaceEdit({ ...edit, content_overrides: value })} />
            <div className="re-content-image"><ContentPreviews recording={recording} current={currentContent} screen={screen} external={external} sources={previewSources}
              time={time} playing={playing} rate={rate} seekVersion={seekVersion} videos={videos} primary={primary} getPrimary={getPrimary} /></div></div> : null}
          cameras={hasCameras ? <>{activeAssets.filter(a => a.kind === 'video').slice(0, 4).map(a => <VideoPreview key={a.id} clip={a} time={time} playing={playing} rate={rate} seekVersion={seekVersion} />)}{!activeAssets.some(a => a.kind === 'video') && <div className="re-placeholder">{t('noCamera')}</div>}</> : null} />
        {external && <details className="re-external-note"><summary>{t('externalAudioShort')}</summary><p>{t('externalAudio')}</p></details>}
        <section className="re-selection-panel" aria-label={t('selection')}>
        <div className="re-transport"><button className="re-play" disabled={!preview || !!busy} onClick={() => { if (audio.paused) audio.play().catch(e => setError(e.message, 'audio')); else audio.pause(); }}>{playing ? t('pause') : t('play')}</button>
          <select aria-label={t('speed')} value={rate} onChange={e => updatePreferences({ rate: Number(e.target.value) })}>{PLAYBACK_RATES.map(r => <option key={r} value={r}>{r}×</option>)}</select>
          <RecordingTime clock={clock} time={time} duration={duration} sourceControl={<TimeField label={t('position')} value={Math.round(time)} max={duration} onChange={seek} onFocus={() => audio?.pause()} />} />
        </div>
        <div className="re-selection"><strong>{t('selection')}</strong>
          {['start_ms', 'end_ms'].map((edge, i) => <div className="re-selection-field" key={edge}>
            <span>{t(i ? 'endpointEnd' : 'endpointStart')}</span>
            <TimeField optional label={t(i ? 'selectionEnd' : 'selectionStart')} value={selection[edge]} max={duration} onChange={value => { setSelection(current => ({ ...current, [edge]: value })); return true; }} />
            <span className="re-muted">{t(selection[edge] == null ? 'endpointUnset' : 'endpointSet')}</span>
            <button onClick={() => setSelection(current => ({ ...current, [edge]: Math.round(time) }))}>{t(i ? 'endHere' : 'startHere')}</button>
            <button disabled={selection[edge] == null} aria-label={t(i ? 'clearSelectionEnd' : 'clearSelectionStart')} onClick={() => setSelection(current => ({ ...current, [edge]: null }))}>{t('clearEndpoint')}</button>
          </div>)}
          <button disabled={!validSelection || !!busy} onClick={() => change('record_ranges', [...edit.record_ranges, selection])}>{t('keep')}</button><button disabled={!validSelection || !!busy} onClick={() => change('record_ranges', removeRange(edit.record_ranges, selection, duration))}>{t('exclude')}</button><button className="re-beep-button" disabled={!validSelection || !!busy} onClick={() => change('beep_ranges', [...edit.beep_ranges, selection])}>{t('addBeep')}</button>
          <button disabled={!validSelection || !!busy || !edit.beep_ranges.some(r => r.start_ms < selection.end_ms && r.end_ms > selection.start_ms)} title={t('removeBeepHint')} onClick={() => change('beep_ranges', removeRange(edit.beep_ranges, selection, duration))}>{t('removeBeepSelection')}</button>
        </div>
        <p className={`re-selection-status ${selectionMessage === 'selectionEqual' || selectionMessage === 'selectionReversed' ? 're-selection-invalid' : ''}`} role="status" aria-live="polite">{t(selectionMessage, { time: validSelection ? formatTime(selection.end_ms - selection.start_ms) : '' })}</p>
        <div className="re-tools"><button disabled={!history.past.length || !!busy} onClick={undo}>{t('undo')}</button><button disabled={!history.future.length || !!busy} onClick={redo}>{t('redo')}</button><label>{t('zoom')} <select value={zoom} onChange={e => updatePreferences({ zoom: Number(e.target.value) })}>{TIMELINE_ZOOMS.map(z => <option key={z} value={z}>{z}×</option>)}</select></label></div>
        </section>
        <CutChimeControl key={recording.id} gaps={chimeGaps} selected={edit.cut_chime_gaps} busy={!!busy || rebuilding} sound={edit.cut_chime_sound} onSoundChange={value => replaceEdit({ ...edit, cut_chime_sound: value })} sampleUrl={`${API}/cut-chime.wav?sound=${edit.cut_chime_sound}`}
          skipConfirm={skipChimeConfirm} onSkipConfirmChange={value => updatePreferences({ skipChimeConfirm: value })}
          onChange={value => replaceEdit({ ...edit, cut_chime_gaps: value })}>
          {(toggle, chimeSettings) => <>
          <Timeline recording={recording} videos={videos} videoTitles={videoTitles} edit={edit} change={change} selection={selection} setSelection={setSelection} time={time} playing={playing} seek={seek} peaks={preview?.peaks} zoom={zoom} chimeGaps={chimeGaps} clock={clock} onChimeToggle={toggle} chimeSettings={chimeSettings} busy={!!busy || rebuilding} contentSegments={contentBand} showContent={hasContent}
            detail={<DetailWaveform key={recording.id} open={detailWaveOpen} onToggle={() => updatePreferences({ detailWaveOpen: !detailWaveOpen })} audioUrl={preview?.audio_url} duration={duration} time={time} playing={playing} selection={selection} setSelection={setSelection} seek={seek} span={detailWaveSpan} setSpan={value => updatePreferences({ detailWaveSpan: value })} recordRanges={edit.record_ranges} clock={clock} />} />

        <section className="re-audio-settings" aria-label={t('audioSettings')}><h3>{t('audioSettings')}</h3><div>
          <span className="re-volume"><button disabled={!audio} aria-pressed={silent} onClick={toggleMute}>{t(silent ? 'unmute' : 'mute')}</button>
            <label>{t('volume')} <input type="range" aria-label={t('volume')} min="0" max="100" step="1" value={Math.round(volume * 100)} disabled={!audio} onChange={changeVolume} /></label><output>{Math.round(volume * 100)}%</output>
          </span>
          <label><input type="checkbox" checked={beepPreview} onChange={e => updatePreferences({ beepPreview: e.target.checked })} /> {t('previewBeep')}</label><span className="re-muted">{t('playOff')}</span>
          {preview && <audio ref={setAudio} src={preview.audio_url} preload="auto" onCanPlay={() => resolveError('audio')} onError={() => setError({ id: 'audioError' }, 'audio')} />}
        </div></section>
          </>}
        </CutChimeControl>
        <RecordingEvents key={`events:${recording.id}`} events={recording.events} time={time} seek={seek} />
      </>}
    </main></div>
  </div>;
}
