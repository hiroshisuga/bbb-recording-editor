# frozen_string_literal: true
require 'minitest/autorun'
require 'tmpdir'
require_relative '../lib/recording_editor'

class VideoMetadataTest < Minitest::Test
  def setup
    @dir = Dir.mktmpdir('video-metadata')
    @id = "#{'e' * 40}-1700000000000"
    @repo = RecordingEditor::Repository.new(raw_root: File.join(@dir, 'raw'), state_root: File.join(@dir, 'state'))
    raw = File.join(@repo.raw_root, @id)
    FileUtils.mkdir_p(File.join(raw, 'deskshare'))
    File.write(File.join(raw, 'deskshare', 'screen.webm'), 'probe fixture')
    File.write(File.join(raw, 'events.xml'), <<~XML)
      <recording>
        <event timestamp="1000" eventname="ParticipantJoinEvent"/>
        <event timestamp="91394" module="bbb-webrtc-sfu" eventname="StartWebRTCDesktopShareEvent"><filename>screen.webm</filename></event>
        <event timestamp="5660964" module="bbb-webrtc-sfu" eventname="StopWebRTCDesktopShareEvent"><filename>screen.webm</filename></event>
      </recording>
    XML
    @rec = @repo.recording(@id)
  end

  def teardown
    FileUtils.remove_entry(@dir)
  end

  def test_assets_report_video_end_without_changing_event_times_or_scanning_packets
    info = { 'streams' => [{ 'codec_type' => 'video', 'tags' => { 'DURATION' => '00:29:49.890000000' } },
                           { 'codec_type' => 'audio' }], 'format' => { 'start_time' => '0', 'duration' => '6000' } }
    calls = []
    @repo.define_singleton_method(:probe) { |path| calls << path; info }
    asset = @rec.assets.first
    assert_equal 1789.89, asset['video_end_pts']
    assert_equal 6_000_000, asset['file_duration_ms']
    assert_equal 90_394, asset['start_ms']
    assert_equal 5_659_964, asset['end_ms']
    assert_equal 1, calls.length
  end

  def test_nonzero_start_pts_stream_durations_and_unknown_lengths
    info = { 'format' => { 'start_time' => '600', 'duration' => '700' } }
    assert_equal 630, @rec.video_end_pts(info, { 'start_time' => '600', 'duration' => '30' })
    assert_equal 630, @rec.video_end_pts(info, { 'tags' => { 'DURATION' => '00:10:30.000' } })
    assert_equal 700, @rec.video_end_pts(info, { 'duration' => 'N/A' })
    assert_nil @rec.video_end_pts({ 'format' => {} }, {})
    assert_nil @rec.video_end_pts(info, nil)
  end

  def test_saving_a_kept_interval_after_video_end_preserves_media_and_sharing_events
    @repo.define_singleton_method(:probe) do |_|
      { 'streams' => [{ 'codec_type' => 'video' }], 'format' => { 'start_time' => '0', 'duration' => '1789.89' } }
    end
    before = @rec.doc.xpath('/recording/event').map(&:to_xml)
    ranges = [{ 'start_ms' => 2_000_000, 'end_ms' => 3_000_000 }]
    result = RecordingEditor::Editor.new(@repo).save(@id, { 'revision' => @rec.revision,
      'record_ranges' => ranges, 'beep_ranges' => [] })
    assert_equal ranges, result['record_ranges']
    after = @repo.recording(@id).current_doc.xpath('/recording/event[@eventname!="RecordStatusEvent"]').map(&:to_xml)
    assert_equal before, after
    assert_equal 'probe fixture', File.read(File.join(@repo.raw_root, @id, 'deskshare', 'screen.webm'))
  end
end
