# BigBlueButton Recording Editor

Trim a lecture, remove a break, or replace a spoken name with a beep. This browser-based editor runs on your BigBlueButton (BBB) server and works with the meeting’s raw files. When you’re ready, rebuild the recording for the standard BBB player.

> [!IMPORTANT]
> **Development status: Alpha testing**
>
> I have tested this editor on several of my own recordings and addressed the major issues I encountered. However, it has not yet been extensively tested in other environments, and additional bugs are likely to be discovered.
>
> Please try it on a test recording first and back up your raw data before editing important recordings. Feedback and bug reports are very welcome.

## Administrator access and privacy

**Only administrators can use the editor.** If you ask an administrator to edit a recording, they can see and hear the original material, including sections excluded from playback and speech masked by beeps. With full-duration capture enabled, this may also include conversations from before recording started or while it was paused.

Before requesting an edit, consider whether the meeting contains sensitive material and let participants know who can review it.

I would like to allow users to edit their own recordings in the future. However, I have not yet found a reliable way to restrict each user’s access to only the recordings they are authorized to edit. Suggestions on how to implement this are welcome.

## What you can edit

- **Recording intervals:** Keep multiple sections of a meeting and cut the gaps between them. Compare the original meeting time with the edited playback time.
- **Audio:** Use the overview and detailed waveforms to find a word or pause. Preview beeps over microphone and screen share audio. Beeps do not affect audio from external video services.
- **Shared content:** Preview slides, whiteboard drawings, screen sharing and webcams. Where both sources are available, choose slides or screen share for a selected interval.
- **Cut chimes:** Right-click a cut boundary to add a sound, or use the ♪ menu to add chimes to all cuts. A chime brings back up to 0.125 seconds from each side of a gap. Video, slides and chat from those moments may be visible.

## Before you record

**The editor needs the meeting’s raw `events.xml` and media. A published recording alone is not enough.** The installer does not change BBB’s recording or retention settings.

**Capture the whole meeting.** By default, BBB saves audio, webcams and screen sharing only while recording is on. To include material from before the first recording mark or during a pause, configure BBB **before creating the meeting**:

1. Set `recordFullDurationMedia=true` in `/etc/bigbluebutton/bbb-web.properties`.
2. When no meetings are running, restart BBB with `sudo bbb-conf --restart`.
3. Create a meeting with recording enabled (`record=true`). Make sure your integration does not override `recordFullDurationMedia` with `false`. Let participants know that media is captured even while recording is off.

Only meetings created with [full-duration capture](https://docs.bigbluebutton.org/development/recording/#how-do-i-change-the-startstop-recording-marks) enabled can include those extra segments. You can still edit existing recordings where raw media remains. Changing the setting cannot recover missing media.

### Keep older recordings editable

**Even with `recordFullDurationMedia=true`, BBB’s default raw data retention period is 14 days.** To edit older recordings, extend retention **before** BBB deletes the raw files. Changing this setting cannot restore raw files that are already gone, even if playback still works.

For example, to keep raw data for published recordings for one year, create or edit `/etc/default/bigbluebutton-cron-config` and set:

```sh
published_days=365
```

BBB’s daily cleanup checks the age of `events.xml` and verifies that publishing completed. Meetings without recording marks have a separate 14-day limit. To keep those for a year too, set `unrecorded_days=365` in the same file. Longer retention uses more disk space. See [BBB’s retention settings](https://docs.bigbluebutton.org/administration/customize/#delete-raw-data-from-published-recordings).

## Install on a BBB server

The editor is for server administrators. It targets BBB 4.x and also reads recording events shared with BBB 3.x. Switching between slides and screen share requires recordings made with BBB 3.x (3.0.14 or later) or 4.x.

Use an existing Ubuntu BBB server with systemd, Nginx, the `bigbluebutton` user and `/usr/bin/bbb-record`. Install Git, sudo, Node.js 20+, npm and Python 3.8+ first. Node.js and npm must be on the system PATH. The BBB HTTPS server block must include `/etc/bigbluebutton/nginx/*.nginx`.

```bash
git clone https://github.com/hiroshisuga/bbb-recording-editor.git
cd bbb-recording-editor
sudo bash deploy.sh
```

The [installer](deploy.sh) uses apt for missing runtime packages, deploys the editor to `/opt/bbb-recording-editor`, and configures Nginx, the systemd service and the rebuild helper.

On first install, set the password for `admin` when prompted. Open `https://<your-bbb-host>/recording-editor/` and sign in with these credentials. This account is separate from Greenlight and Linux. The interface is available in English and Japanese.

To update, wait for save and rebuild jobs to finish, then run `git pull --ff-only` and `sudo bash deploy.sh` from your checkout on `main`. Existing settings and credentials are preserved.

## Try your first edit

Start with a test meeting that has raw media and at least one recording interval.

> [!NOTE]
> **The first time you open a recording**, the server prepares the preview audio and generates the overview waveform. This can take a while, especially for long meetings or on a busy server. When you reopen the recording, the editor reuses the cached preview if the source audio and timing are unchanged.

1. Set **Raw data status** to **Raw present** and open the meeting.
2. To trim the introduction, pause where the talk begins. **Shift-click** the start of the waveform, then choose **Exclude from recording**.
3. To add a section back, drag across either waveform and choose **Keep in recording**. Drag the interval edges to fine-tune the cut. Saving to raw requires at least one kept interval.
4. For other edits, select a range and choose **Add beep** or **Change displayed content…**. To remove a beep, right-click its bar and choose **Delete beep**.

The preview plays the original timeline, including excluded sections. **Apply beeps to audio preview** changes only what you hear in the editor.

## Save and rebuild

To update playback, choose **Save to raw…**, review the changes and confirm. When the save finishes, choose **Rebuild recording…**. Saving a draft is optional.

| Action | What happens |
| --- | --- |
| **Save draft** | Saves edits on the server without changing raw files or playback. Resume from **Status & notifications** → **Load draft**. |
| **Save to raw…** | Backs up and updates `events.xml`. For beeps and chimes, the XML points to edited audio files. The originals are retained. Existing playback stays unchanged. |
| **Rebuild recording…** | Asks BBB to regenerate playback from the saved raw files. Drafts are not included. |

> **Before rebuilding:** BBB removes and regenerates published and unpublished playback files for all installed recording formats. Playback is unavailable during processing. Once it finishes, check the recording and its visibility settings. If you use Greenlight, verify publication, listing and protection there.

To undo all saved edits, choose **Status & notifications** → **Restore original state…**. This restores the raw files to their state before the first save in this editor. Rebuild to update playback. No additional raw save is needed.

## Files and disk space

Opening a meeting can create a preview cache even if you never save. **The first save to raw copies the original audio, webcam and screen share files**, so allow space for a second copy of that media plus previews, edited files and temporary audio mixes.

By default, the editor stores the following files under `/var/lib/bbb-recording-editor/<meeting-id>/`. BBB’s raw cleanup does **not** remove this directory. It can retain sensitive original material after BBB deletes the raw recording. Restrict access and include it in your storage and retention plans.

| When | Files in the meeting directory |
| --- | --- |
| Preview | `preview/<key>/audio.webm` and `peaks.json` cache the audio and overview waveform. Detailed waveform tiles appear on demand in `waveform-v1/*.json` under the same key. |
| Save draft | `draft.json` holds the latest draft. |
| First save to raw | `original-events.xml`, `original.json` and `original-media/` preserve the starting state for later edits and restoration. |
| Save to raw | `saved.json` records the latest settings and `edit-*.json` keeps the save history. |
| Restore original state | `reset-*/` archives the previous XML, settings, draft and generated media when present. `reset-*.json` records the operation. |
| Rebuild | `rebuild-request.json` tracks the request and `title-restore-*.json` tracks title restoration by format. |

**In BBB’s raw directory** (`/var/bigbluebutton/recording/raw/<meeting-id>/`), each raw save backs up `events.xml` as `events.xml.bak.*` before updating it. Audio edits can add `bbb-editor-*` files under `audio/` or `deskshare/`, including `audio/bbb-editor-cue-*.wav` for chimes. These files may be referenced by the current XML or earlier backups.

**Intermediate files:** Preview generation writes `mix-*.filter` scripts and `mix-*.flac` audio in the preview cache. Successful generation removes the FLAC files but leaves the scripts. Raw saves use `staging-*/` in the meeting directory and normally remove it when the job ends. Interrupted jobs can leave temporary files behind.

<details>
<summary>Files installed by deploy.sh (default paths)</summary>

- Application: `/opt/bbb-recording-editor/` (including `build-editor/`). The installer builds in `/opt/.bbb-recording-editor.stage-*` and uses `/run/bbb-recording-editor-install.lock`.
- Configuration: `/etc/bbb-recording-editor.env`. Set `BBB_EDITOR_STATE_ROOT` and `BBB_EDITOR_RAW_ROOT` here for custom storage paths.
- Nginx: `/etc/bigbluebutton/nginx/recording-editor.nginx` and `/etc/nginx/bbb-recording-editor.htpasswd`.
- Service: `/etc/systemd/system/bbb-recording-editor.service` and `/etc/systemd/system/bbb-recording-editor.service.d/rebuild.conf`.
- Rebuild helper: `/usr/local/sbin/bbb-recording-editor-rebuild` and `/etc/sudoers.d/bbb-recording-editor`.
- Title restoration: `00_recording_editor_title.rb` in both `post_process/` and `post_publish/` under `/usr/local/bigbluebutton/core/scripts/`.
- Deployment backups: `/var/backups/bbb-recording-editor/<timestamp-id>/` contains the installation report (`installation.json`) and any backed-up configuration. Updates retain the previous app in `/opt/bbb-recording-editor.previous-*/`.

</details>

## About this project

[BigBlueButton issue #26020](https://github.com/bigbluebutton/bigbluebutton/issues/26020) describes the original proposal for a visual editor to adjust recording intervals and redact audio. The screenshots in that issue show an earlier version of the editor. The current interface looks different.

This independent project started from BigBlueButton’s [official playback application](https://github.com/bigbluebutton/bbb-playback). AI coding tools wrote most of the code for this editor.

[Report an issue](https://github.com/hiroshisuga/bbb-recording-editor/issues) · [LGPL-3.0](LICENSE) · [開発記録詳細 (Japanese)](開発記録詳細.md)
