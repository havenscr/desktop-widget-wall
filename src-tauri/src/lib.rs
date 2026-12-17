/*
  ========================================================================
  WIDGET WALL DESKTOP - Tauri Backend Entry Point
  Copyright (c) 2024-2025 Havens Consulting Inc. All Rights Reserved.
  Fingerprint: AE-WWD-9F7C3E2A | analyticendeavors.com
  ========================================================================
*/

// Off Windows only the unit tests build, so the Windows-only code paths look unused there.
#![cfg_attr(not(windows), allow(dead_code, unused_imports, unused_variables))]

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::{
    Emitter, Manager, State,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

// Windows Media Session API imports
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
#[cfg(windows)]
use windows::Foundation::TimeSpan;
#[cfg(windows)]
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
#[cfg(windows)]
use windows::Media::MediaPlaybackAutoRepeatMode;

// Windows Core Audio API imports
#[cfg(windows)]
use windows::Win32::Media::Audio::{
    eCapture, eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IAudioSessionControl,
    IAudioSessionControl2, IAudioSessionEnumerator, IAudioSessionManager2, IMMDevice,
    IMMDeviceCollection, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
    DEVICE_STATE_ACTIVE,
};
#[cfg(windows)]
use windows::Win32::Storage::FileSystem::WIN32_FIND_DATAW;
#[cfg(windows)]
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ,
};

// Windows Shell Link imports for Recent Files
#[cfg(windows)]
use windows::core::{Interface, PCWSTR};
#[cfg(windows)]
use windows::Win32::Foundation::BOOL;
#[cfg(windows)]
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

// File system
use std::fs;
use std::path::PathBuf;

mod audio_analysis;
mod wall2_window;
mod wall2_winutil;
mod wall2_arrange;
mod wall2_zones;
mod wall2_keylib;
mod wall2_powertoys;
mod wall2_sharex;
mod wall2_keys;
#[cfg(windows)]
mod display_watch;
mod wall2_feeds;
mod wall2_checklist;
mod wall2_home;
mod wall2_desk;
mod wall2_desk_token;
mod wall2_studio;
mod wall2_lightsync;
mod wall2_meet;
mod wall2_oauth;
mod wall2_spotify;
mod wall2_spotify_launch;
mod wall2_spotify_log;
mod wall2_spotify_page;
mod wall2_youtube;
mod wall2_youtube_log;
mod wall2_outlook_log;
mod wall2_youtube_played;
mod wall2_omni;
mod wall2_power;
mod wall2_signals;
mod wall2_recorder;
mod wall2_studio_keys;
mod wall2_sonos;
mod wall2_media;
mod wall2_sonos_log;
mod wall2_sonos_read;
mod wall2_watch;
mod wall2_tools;
mod wall2_captures;
mod wall2_captures_media;
mod wall2_share;
mod wall2_recent;
mod wall2_dictations;
mod wall2_onair;
mod wall2_stagepop;
mod wall2_stagepop_cmd;
mod wall2_keylights;
mod wall2_keylights_cmd;
mod wall2_weather;
use audio_analysis::{AudioAnalyzer, AudioLevels};

// ================================================================
// SLEEP STATE - what decides whether the WebView and the audio push run
// ================================================================

/// The user hid the window to the tray or minimized it. Lock and display-off
/// never touch this, so waking from them cannot show a window the user hid.
static USER_HIDDEN: AtomicBool = AtomicBool::new(false);
/// Last value handed to the WebView2 controller's SetIsVisible.
static WEBVIEW_SHOWN: AtomicBool = AtomicBool::new(true);

pub(crate) fn webview_shown() -> bool { WEBVIEW_SHOWN.load(Ordering::SeqCst) }
/// The visualizer wants levels (it is drawing, and not in InfiniDream mode).
/// Set by the `set_audio_push` command.
static AUDIO_PUSH_REQUESTED: AtomicBool = AtomicBool::new(true);
/// For the display watcher callback, which has no other way to reach the app.
static APP_HANDLE: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

/// Window label of the old app (the config gives its window no label).
const MAIN_LABEL: &str = "main";
/// Window label of Wall 2 (`tauri.wall2.conf.json`).
const WALL2_LABEL: &str = "wall2";

/// The app's one window: the old app's (`MAIN_LABEL`) or Wall 2's (`WALL2_LABEL`).
/// Behaviour only the old app has must look up `MAIN_LABEL` directly, so it
/// finds nothing, and skips itself, in Wall 2.
fn app_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window(MAIN_LABEL)
        .or_else(|| app.get_webview_window(WALL2_LABEL))
}

/// Levels are only worth computing when someone can see them.
fn audio_push_active() -> bool {
    WEBVIEW_SHOWN.load(Ordering::SeqCst) && AUDIO_PUSH_REQUESTED.load(Ordering::SeqCst)
}

/// Turn the `audio-levels` push on or off. The visualizer calls this when it
/// stops drawing (hidden, InfiniDream mode) and when it resumes. While off the
/// capture thread still drains the ring but skips analysis and the emit.
#[tauri::command]
async fn set_audio_push(enabled: bool) -> Result<(), String> {
    AUDIO_PUSH_REQUESTED.store(enabled, Ordering::SeqCst);
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
struct DisplayState {
    visible: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<&'static str>,
}

// Audio device info for frontend
#[cfg(windows)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_input: bool,
    pub is_loopback: bool,
}

// ================================================================
// NOW PLAYING - Windows Media Session API
// ================================================================

/// Playback status enum matching Windows Media Session states
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackStatus {
    Playing,
    Paused,
    Stopped,
    Changing,
    Unknown,
}

/// Repeat mode enum matching Windows Media Session states
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum RepeatMode {
    None,
    Track,
    List,
}

/// Now playing information from Windows Media Session
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NowPlayingInfo {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_art_base64: Option<String>,
    pub album_art_mime: Option<String>,
    pub playback_status: PlaybackStatus,
    pub source_app: Option<String>,
    pub position_seconds: Option<f64>,
    pub duration_seconds: Option<f64>,
    pub shuffle_active: Option<bool>,
    pub repeat_mode: Option<RepeatMode>,
    /// True when the track is unchanged since the previous poll. In that case
    /// album_art_* are omitted and the frontend keeps the art it already has.
    #[serde(default)]
    pub art_unchanged: bool,
    /// The media session's own app id (a Windows AppUserModelId, or a process name such as
    /// `Spotify.exe`), so the front end can name the player and find its audio session.
    pub source_app_id: Option<String>,
    /// The track the art belongs to (title, artist, album and app). A caller that passes it
    /// back as `art_for` is told `art_unchanged` only while it still matches, so a caller
    /// that lost its copy (a reload, a dropped answer) gets the art again.
    pub art_key: Option<String>,
    /// Wall 2 only: the session says it plays but its timeline has run past its end (or sat at
    /// its end), so it is reported as paused and the wall shows "last played".
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ended: bool,
    /// Wall 2 only: the shown session's key (`wall2_media::session_keys`), sent back with every media
    /// command so the command lands on that session even when two sessions share an app id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_key: Option<String>,
    /// The session lets the wall move its playback position (the session's own seek switch), so the
    /// Listen time bar is clickable only when this is true. False when it cannot be read.
    #[serde(default)]
    pub can_seek: bool,
    /// The session takes a shuffle change (its own shuffle switch). False when it cannot be read.
    #[serde(default)]
    pub can_shuffle: bool,
    /// The session takes a repeat change (its own repeat switch). False when it cannot be read.
    #[serde(default)]
    pub can_repeat: bool,
}

impl Default for NowPlayingInfo {
    fn default() -> Self {
        Self {
            title: None,
            artist: None,
            album: None,
            album_art_base64: None,
            album_art_mime: None,
            playback_status: PlaybackStatus::Unknown,
            source_app: None,
            position_seconds: None,
            duration_seconds: None,
            shuffle_active: None,
            repeat_mode: None,
            art_unchanged: false,
            source_app_id: None,
            art_key: None,
            ended: false,
            session_key: None,
            can_seek: false,
            can_shuffle: false,
            can_repeat: false,
        }
    }
}

/// Ring capacity in samples. Power of two so the index wrap is a mask.
/// At 48 kHz stereo this is ~85 ms of audio, far more than the 33 ms the
/// visualizer consumes per frame.
const AUDIO_RING_CAPACITY: usize = 8192;

/// Lock-free single-producer / single-consumer ring for captured audio.
///
/// The producer is the WASAPI data callback, which Windows runs on the audio
/// engine's MMCSS real-time thread. It must never block and never move memory.
/// The previous implementation did both: a `Mutex<Vec<f32>>` shared with a
/// UI-priority consumer (priority inversion against the audio engine), plus a
/// `drain(0..4096)` 16 KB memmove that ran on *every* callback because the
/// producer (~96k samples/sec at 48 kHz stereo) permanently outran the consumer
/// (512 samples per 33 ms poll, ~15.5k/sec), pinning the buffer at its cap.
/// Both showed up as system-wide stutter.
///
/// Samples are stored as `AtomicU32` bit patterns so the whole thing is safe
/// Rust with no `unsafe`; on x86 a relaxed atomic store is a plain `mov`.
/// Writes are wait-free and overwrite the oldest samples. Dropping stale audio
/// is correct here: the visualizer only ever wants the most recent window.
pub struct AudioRing {
    slots: Box<[AtomicU32]>,
    /// Total samples ever written. Monotonic.
    written: AtomicU64,
    /// How far the consumer has read. Used to distinguish "new audio" from
    /// "producer is idle", which the frontend relies on to detect silence.
    read_to: AtomicU64,
}

impl AudioRing {
    fn new() -> Self {
        Self {
            slots: (0..AUDIO_RING_CAPACITY)
                .map(|_| AtomicU32::new(0))
                .collect(),
            written: AtomicU64::new(0),
            read_to: AtomicU64::new(0),
        }
    }

    /// Producer side. Wait-free: no lock, no allocation, no memmove.
    fn write(&self, data: &[f32]) {
        let start = self.written.load(Ordering::Relaxed);
        for (i, &sample) in data.iter().enumerate() {
            let idx = (start.wrapping_add(i as u64) as usize) & (AUDIO_RING_CAPACITY - 1);
            self.slots[idx].store(sample.to_bits(), Ordering::Relaxed);
        }
        // Release pairs with the consumer's Acquire load so the samples above
        // are visible before the new count is.
        self.written
            .store(start.wrapping_add(data.len() as u64), Ordering::Release);
    }

    /// Consumer side. Copies up to `max` of the most recent samples into `out`
    /// (cleared first, capacity reused so the 30Hz consumer does not
    /// allocate), oldest first. Leaves `out` empty when the producer has
    /// written nothing new since the last call, which is how the frontend
    /// recognises a silent endpoint.
    fn take_recent_into(&self, max: usize, out: &mut Vec<f32>) {
        out.clear();
        let end = self.written.load(Ordering::Acquire);
        let last = self.read_to.swap(end, Ordering::AcqRel);
        if end <= last {
            return;
        }
        // Never read further back than the ring actually holds.
        let fresh = (end - last).min(AUDIO_RING_CAPACITY as u64) as usize;
        let count = fresh.min(max);
        let start = end - count as u64;
        out.extend((0..count).map(|i| {
            let idx = (start.wrapping_add(i as u64) as usize) & (AUDIO_RING_CAPACITY - 1);
            f32::from_bits(self.slots[idx].load(Ordering::Relaxed))
        }));
    }

    /// Drop anything buffered so a new capture does not start with samples from
    /// the previous device. Also how the capture loop drains while the push is
    /// off: the ring overwrites old samples anyway, this just marks them read.
    fn reset(&self) {
        let end = self.written.load(Ordering::Acquire);
        self.read_to.store(end, Ordering::Release);
    }
}

// Shared audio buffer - only this crosses thread boundaries
pub struct SharedAudioBuffer {
    samples: AudioRing,
    /// FFT plan and scratch buffers, reused for every event. A Mutex is fine
    /// here: only the capture loop and the pull-mode fallback command take it,
    /// never the real-time capture callback.
    analysis: Mutex<AnalysisState>,
    is_capturing: AtomicBool,
    current_device: Mutex<Option<String>>,
    stop_signal: AtomicBool,
    // Capture ID to prevent race conditions - each capture gets a unique ID
    // Threads only respond to stop signals if their ID matches current_capture_id
    current_capture_id: AtomicU64,
}

impl Default for SharedAudioBuffer {
    fn default() -> Self {
        Self {
            samples: AudioRing::new(),
            analysis: Mutex::new(AnalysisState::default()),
            is_capturing: AtomicBool::new(false),
            current_device: Mutex::new(None),
            stop_signal: AtomicBool::new(false),
            current_capture_id: AtomicU64::new(0),
        }
    }
}

/// Response from Google Maps Distance Matrix API
#[derive(Debug, Clone, serde::Serialize)]
pub struct DriveTimeResponse {
    pub duration_seconds: u64,
    pub duration_text: String,
    pub duration_in_traffic_seconds: Option<u64>,
    pub duration_in_traffic_text: Option<String>,
    pub traffic_delay_seconds: Option<i64>,
}

/// Get drive time from origin to destination using Google Maps Distance Matrix API
#[tauri::command]
async fn get_drive_time(
    api_key: String,
    origin_lat: f64,
    origin_lng: f64,
    destination: String,
) -> Result<DriveTimeResponse, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<DriveTimeResponse, String> {
        let url = format!(
            "https://maps.googleapis.com/maps/api/distancematrix/json?origins={},{}&destinations={}&departure_time=now&key={}",
            origin_lat,
            origin_lng,
            urlencoding::encode(&destination),
            api_key
        );

        let http_response = ureq::get(&url)
            .timeout(std::time::Duration::from_secs(10))
            .call()
            .map_err(|e| format!("HTTP request failed: {}", e))?;

        let body = http_response.into_string()
            .map_err(|e| format!("Failed to read response: {}", e))?;

        let response: serde_json::Value = serde_json::from_str(&body)
            .map_err(|e| format!("JSON parse failed: {}", e))?;

        // Check API status
        let status = response["status"].as_str().unwrap_or("UNKNOWN");
        if status != "OK" {
            return Err(format!("API error: {}", status));
        }

        // Get the first element from the response
        let element = &response["rows"][0]["elements"][0];
        let element_status = element["status"].as_str().unwrap_or("UNKNOWN");
        if element_status != "OK" {
            return Err(format!("Route error: {}", element_status));
        }

        // Extract duration (without traffic)
        let duration = &element["duration"];
        let duration_seconds = duration["value"].as_u64().unwrap_or(0);
        let duration_text = duration["text"].as_str().unwrap_or("").to_string();

        // Extract duration in traffic (if available)
        let duration_in_traffic = &element["duration_in_traffic"];
        let (duration_in_traffic_seconds, duration_in_traffic_text): (Option<u64>, Option<String>) =
            if duration_in_traffic.is_object() {
                (
                    duration_in_traffic["value"].as_u64(),
                    duration_in_traffic["text"].as_str().map(|s: &str| s.to_string()),
                )
            } else {
                (None, None)
            };

        // Calculate traffic delay
        let traffic_delay_seconds = match (duration_in_traffic_seconds, duration_seconds) {
            (Some(traffic), base) if base > 0 => Some(traffic as i64 - base as i64),
            _ => None,
        };

        Ok(DriveTimeResponse {
            duration_seconds,
            duration_text,
            duration_in_traffic_seconds,
            duration_in_traffic_text,
            traffic_delay_seconds,
        })
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

/// Response from address validation via Google Maps Geocoding API
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AddressValidationResponse {
    pub is_valid: bool,
    pub formatted_address: Option<String>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
}

/// Validate an address using Google Maps Geocoding API
#[tauri::command]
async fn validate_address(
    api_key: String,
    address: String,
) -> Result<AddressValidationResponse, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<AddressValidationResponse, String> {
        let url = format!(
            "https://maps.googleapis.com/maps/api/geocode/json?address={}&key={}",
            urlencoding::encode(&address),
            api_key
        );

        let http_response = ureq::get(&url)
            .timeout(std::time::Duration::from_secs(10))
            .call()
            .map_err(|e| format!("HTTP request failed: {}", e))?;

        let body = http_response
            .into_string()
            .map_err(|e| format!("Failed to read response: {}", e))?;

        let response: serde_json::Value =
            serde_json::from_str(&body).map_err(|e| format!("JSON parse failed: {}", e))?;

        let status = response["status"].as_str().unwrap_or("UNKNOWN");

        if status == "OK" {
            if let Some(results) = response["results"].as_array() {
                if let Some(result) = results.first() {
                    let formatted = result["formatted_address"].as_str().map(String::from);
                    let location = &result["geometry"]["location"];
                    let lat = location["lat"].as_f64();
                    let lng = location["lng"].as_f64();

                    return Ok(AddressValidationResponse {
                        is_valid: true,
                        formatted_address: formatted,
                        lat,
                        lng,
                    });
                }
            }
        }

        // Address not found or API error - return invalid
        Ok(AddressValidationResponse {
            is_valid: false,
            formatted_address: None,
            lat: None,
            lng: None,
        })
    })
    .await
    .map_err(|e| format!("Task failed: {}", e))?
}

// List all available audio devices (async to avoid blocking main thread)
#[cfg(windows)]
#[tauri::command]
async fn list_audio_devices() -> Vec<AudioDeviceInfo> {
    // Run device enumeration in a blocking thread pool
    tauri::async_runtime::spawn_blocking(|| {
        let mut devices = Vec::new();
        let host = cpal::default_host();

        // Get input devices (microphones)
        if let Ok(input_devices) = host.input_devices() {
            for device in input_devices {
                if let Ok(name) = device.name() {
                    devices.push(AudioDeviceInfo {
                        id: format!("input:{}", name),
                        name: name.clone(),
                        is_input: true,
                        is_loopback: false,
                    });
                }
            }
        }

        // Get output devices (for loopback capture)
        if let Ok(output_devices) = host.output_devices() {
            for device in output_devices {
                if let Ok(name) = device.name() {
                    devices.push(AudioDeviceInfo {
                        id: format!("loopback:{}", name),
                        name: format!("{} (Loopback)", name),
                        is_input: false,
                        is_loopback: true,
                    });
                }
            }
        }

        devices
    })
    .await
    .unwrap_or_default()
}

// Start audio capture from specified device
//
// `async` on purpose: Tauri v2 runs non-async commands on the main thread, and
// this one used to block the message pump for 150ms on every capture restart.
// The settle wait now happens on the spawned capture thread instead.
#[tauri::command]
async fn start_audio_capture(
    device_id: String,
    app: tauri::AppHandle,
    state: State<'_, Arc<SharedAudioBuffer>>,
) -> Result<String, String> {
    // Generate new capture ID FIRST - this invalidates any running capture
    let new_capture_id = state.current_capture_id.fetch_add(1, Ordering::SeqCst) + 1;
    println!("Starting new capture session, ID={}", new_capture_id);

    // Signal any existing capture to stop. The old thread notices on its next
    // tick; the settle wait is done by the new thread below so no UI-facing
    // thread blocks here.
    state.stop_signal.store(true, Ordering::SeqCst);

    let parts: Vec<&str> = device_id.splitn(2, ':').collect();
    if parts.len() != 2 {
        return Err("Invalid device ID format".to_string());
    }

    let device_type = parts[0].to_string();
    let device_name = parts[1].to_string();

    // Update current device
    if let Ok(mut dev) = state.current_device.lock() {
        *dev = Some(device_id.clone());
    }

    // Clone the Arc for the audio thread
    let buffer = Arc::clone(&state.inner());

    // Spawn audio capture on a dedicated thread
    let device_name_clone = device_name.clone();
    let device_type_clone = device_type.clone();
    thread::spawn(move || {
        // Give the outgoing capture time to notice the stop signal, then clear
        // it so this capture is not immediately told to stop.
        thread::sleep(std::time::Duration::from_millis(150));
        buffer.stop_signal.store(false, Ordering::SeqCst);
        // Drop anything the previous device left in the ring.
        buffer.samples.reset();

        println!(
            "Starting audio capture: type={}, device={}, capture_id={}",
            device_type_clone, device_name_clone, new_capture_id
        );
        match run_audio_capture(
            &device_type_clone,
            &device_name_clone,
            buffer,
            new_capture_id,
            app,
        ) {
            Ok(_) => println!("Audio capture ended normally (ID={})", new_capture_id),
            Err(e) => eprintln!("Audio capture error (ID={}): {}", new_capture_id, e),
        }
    });

    Ok(format!(
        "Started capturing from: {} (type: {}) [capture_id={}]",
        device_name, device_type, new_capture_id
    ))
}

fn run_audio_capture(
    device_type: &str,
    device_name: &str,
    buffer: Arc<SharedAudioBuffer>,
    capture_id: u64,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let host = cpal::default_host();

    println!("Looking for {} device: '{}'", device_type, device_name);

    let device = if device_type == "input" {
        host.input_devices()
            .map_err(|e| e.to_string())?
            .find(|d| d.name().map(|n| n == device_name).unwrap_or(false))
            .ok_or_else(|| format!("Input device not found: {}", device_name))?
    } else if device_type == "loopback" {
        // For WASAPI loopback, we get an output device and use it for input
        // CPAL will automatically enable loopback mode when we call build_input_stream
        let output_device = host
            .output_devices()
            .map_err(|e| e.to_string())?
            .find(|d| d.name().map(|n| n == device_name).unwrap_or(false))
            .ok_or_else(|| format!("Output device not found for loopback: {}", device_name))?;
        println!(
            "Found output device for loopback: {:?}",
            output_device.name()
        );
        output_device
    } else {
        return Err("Unknown device type".to_string());
    };

    // For loopback on Windows, we use the default output config since we're capturing from an output device
    let config = if device_type == "input" {
        device.default_input_config().map_err(|e| e.to_string())?
    } else {
        // For loopback on WASAPI, use the output device's default output config
        // CPAL will detect this is an output device and enable loopback mode automatically
        device
            .default_output_config()
            .map_err(|e| format!("Failed to get output config for loopback: {}", e))?
    };

    let sample_format = config.sample_format();
    println!(
        "Audio config: sample_format={:?}, channels={}, sample_rate={}",
        sample_format,
        config.channels(),
        config.sample_rate().0
    );
    if let Ok(mut state) = buffer.analysis.lock() {
        state
            .analyzer
            .configure(config.channels() as usize, config.sample_rate().0);
    }
    let config: cpal::StreamConfig = config.into();

    let buffer_clone = Arc::clone(&buffer);
    let sample_counter = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counter_clone = sample_counter.clone();
    let err_fn = |err| eprintln!("Audio stream error: {}", err);

    let stream = match sample_format {
        cpal::SampleFormat::F32 => {
            let counter = counter_clone.clone();
            device.build_input_stream(
                &config,
                move |data: &[f32], _: &_| {
                    let prev = counter.fetch_add(data.len(), std::sync::atomic::Ordering::SeqCst);
                    // Log first few batches to confirm we're receiving data
                    if prev == 0 {
                        let max_val = data.iter().map(|x| x.abs()).fold(0.0f32, f32::max);
                        println!(
                            "First audio batch: {} samples, max={:.4}",
                            data.len(),
                            max_val
                        );
                    }
                    buffer_clone.samples.write(data);
                },
                err_fn,
                None,
            )
        }
        cpal::SampleFormat::I16 => device.build_input_stream(
            &config,
            move |data: &[i16], _: &_| {
                // Convert on the stack, then one wait-free ring write. Stack
                // chunking keeps this allocation-free on the real-time thread.
                let mut scratch = [0.0f32; 1024];
                for chunk in data.chunks(scratch.len()) {
                    for (dst, &src) in scratch.iter_mut().zip(chunk) {
                        *dst = src as f32 / i16::MAX as f32;
                    }
                    buffer_clone.samples.write(&scratch[..chunk.len()]);
                }
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            &config,
            move |data: &[u16], _: &_| {
                let mut scratch = [0.0f32; 1024];
                for chunk in data.chunks(scratch.len()) {
                    for (dst, &src) in scratch.iter_mut().zip(chunk) {
                        *dst = (src as f32 / u16::MAX as f32) * 2.0 - 1.0;
                    }
                    buffer_clone.samples.write(&scratch[..chunk.len()]);
                }
            },
            err_fn,
            None,
        ),
        _ => return Err("Unsupported sample format".to_string()),
    }
    .map_err(|e| {
        eprintln!("Failed to build input stream: {}", e);
        e.to_string()
    })?;

    stream.play().map_err(|e| {
        eprintln!("Failed to play stream: {}", e);
        e.to_string()
    })?;

    println!(
        "Audio stream started successfully, capturing from: {} (ID={})",
        device_name, capture_id
    );
    buffer.is_capturing.store(true, Ordering::SeqCst);

    // Keep stream alive until stop signal AND we're no longer the current capture
    // This prevents race conditions where a new capture starts before we fully exit
    let start_time = std::time::Instant::now();
    let startup_immunity_ms = 500; // Ignore stop signals for first 500ms
    const SILENT_HEARTBEAT: std::time::Duration = std::time::Duration::from_secs(1);
    let mut silence_announced = false;
    let mut last_silent_emit = std::time::Instant::now();

    loop {
        // 33ms: this loop doubles as the 30Hz level pump. Pushing from here
        // replaced a 30x/sec invoke('get_audio_levels') round-trip from the
        // renderer, which is 30 fewer IPC hops per second and, more importantly,
        // keeps the ring consumer running at producer pace.
        thread::sleep(std::time::Duration::from_millis(33));

        // The light sync needs the analysis even when nobody is drawing; the emit below stays tied to the visualizer.
        let push = audio_push_active();
        let sync = wall2_lightsync::sync_on();
        if !push && !sync {
            // Nobody is drawing and no light sync runs: hidden, locked, displays off, or a mode that
            // ignores audio. Mark the ring read so nothing stale is analyzed
            // when the push resumes, and skip the FFT and the IPC entirely.
            buffer.samples.reset();
            silence_announced = false;
        } else {
            let levels = compute_audio_levels(&buffer);
            if sync {
                // One slot, newest wins: empty bands mean silence.
                wall2_lightsync::publish(&levels.bands);
            }
            if !push {
                // Sync only: nothing is emitted to the web view.
            } else if !levels.waveform.is_empty() {
                let _ = app.emit("audio-levels", &levels);
                silence_announced = false;
            } else if !silence_announced
                || last_silent_emit.elapsed() >= SILENT_HEARTBEAT
            {
                // Silence: one empty event so the frontend zeroes its levels,
                // then a 1Hz heartbeat instead of 30Hz so the frontend's
                // watchdog still sees a live capture thread.
                let _ = app.emit("audio-levels", &levels);
                silence_announced = true;
                last_silent_emit = std::time::Instant::now();
            }
        }

        let current_id = buffer.current_capture_id.load(Ordering::SeqCst);
        let stop_requested = buffer.stop_signal.load(Ordering::SeqCst);
        let elapsed_ms = start_time.elapsed().as_millis();

        // During startup immunity, only exit if we're replaced by a newer capture
        if elapsed_ms < startup_immunity_ms as u128 {
            if current_id != capture_id {
                println!(
                    "Audio capture (ID={}) superseded by newer capture (ID={}), exiting",
                    capture_id, current_id
                );
                break;
            }
            // Ignore stop_signal during immunity period
            continue;
        }

        // After immunity period, exit on stop signal OR if superseded
        if stop_requested || current_id != capture_id {
            if current_id != capture_id {
                println!(
                    "Audio capture (ID={}) superseded by newer capture (ID={})",
                    capture_id, current_id
                );
            } else {
                println!("Audio capture (ID={}) received stop signal", capture_id);
            }
            break;
        }
    }

    buffer.is_capturing.store(false, Ordering::SeqCst);
    println!("Audio capture thread exiting (ID={})", capture_id);
    Ok(())
}

// Stop audio capture
#[tauri::command]
async fn stop_audio_capture(state: State<'_, Arc<SharedAudioBuffer>>) -> Result<String, String> {
    state.stop_signal.store(true, Ordering::SeqCst);

    if let Ok(mut dev) = state.current_device.lock() {
        *dev = None;
    }

    Ok("Audio capture stopped".to_string())
}

/// Spectrum analyzer plus the reusable buffer the ring is drained into.
/// The analysis itself (mono mix, Hann window, FFT, bands) lives in
/// `audio_analysis.rs`.
#[derive(Default)]
pub struct AnalysisState {
    analyzer: AudioAnalyzer,
    raw: Vec<f32>,
}

/// Pull the newest samples off the ring and analyze them.
///
/// Shared by the `audio-levels` push emitted from the capture thread and by the
/// `get_audio_levels` command that remains as a pull-mode fallback.
fn compute_audio_levels(buffer: &SharedAudioBuffer) -> AudioLevels {
    let Ok(mut state) = buffer.analysis.lock() else {
        return AudioLevels::silent();
    };
    let state = &mut *state;
    // Enough whole frames for one FFT window. Capped by the ring, which holds
    // 8192 samples, so 8 channels still fit.
    let channels = state.analyzer.channels();
    let max = (audio_analysis::FFT_SIZE * channels).min(AUDIO_RING_CAPACITY / channels * channels);
    buffer.samples.take_recent_into(max, &mut state.raw);
    state.analyzer.process(&state.raw)
}

/// Pull-mode fallback for the visualizer.
///
/// `async` on purpose: Tauri v2 runs non-async commands on the main thread, so
/// the previous sync version put this on the window's message pump. It is now
/// only a fallback - the normal path is the `audio-levels` event pushed from
/// the capture thread, which costs no IPC round-trips at all.
#[tauri::command]
async fn get_audio_levels(state: State<'_, Arc<SharedAudioBuffer>>) -> Result<AudioLevels, String> {
    Ok(compute_audio_levels(&state))
}

// Get current capture status
#[tauri::command]
async fn get_audio_status(
    state: State<'_, Arc<SharedAudioBuffer>>,
) -> Result<(bool, Option<String>), String> {
    let is_capturing = state.is_capturing.load(Ordering::SeqCst);
    let device = state.current_device.lock().ok().and_then(|d| d.clone());
    Ok((is_capturing, device))
}

// Get the current Windows default audio output device name
// This uses the Windows Core Audio API to get the actual system default
#[tauri::command]
async fn get_default_output_device() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        // Use cpal to get the default output device name - this is the simplest approach
        // and matches what list_audio_devices returns
        let host = cpal::default_host();
        if let Some(device) = host.default_output_device() {
            if let Ok(name) = device.name() {
                println!("Default output device: {}", name);
                return Some(name);
            }
        }
        None
    })
    .await
    .unwrap_or(None)
}

// Get the loopback device ID for the current Windows default audio output
// Returns the device ID that can be passed directly to start_audio_capture
#[tauri::command]
async fn get_default_loopback_device() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let host = cpal::default_host();
        if let Some(device) = host.default_output_device() {
            if let Ok(name) = device.name() {
                // Return the loopback device ID format used by list_audio_devices
                let loopback_id = format!("loopback:{}", name);
                println!("Default loopback device: {}", loopback_id);
                return Some(loopback_id);
            }
        }
        None
    })
    .await
    .unwrap_or(None)
}

// ================================================================
// NOW PLAYING COMMANDS - Windows Media Session
// ================================================================

/// Convert Windows playback status to our enum
#[cfg(windows)]
fn convert_playback_status(
    status: GlobalSystemMediaTransportControlsSessionPlaybackStatus,
) -> PlaybackStatus {
    match status {
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing => PlaybackStatus::Playing,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused => PlaybackStatus::Paused,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Stopped => PlaybackStatus::Stopped,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Changing => {
            PlaybackStatus::Changing
        }
        _ => PlaybackStatus::Unknown,
    }
}

/// Extract friendly app name from AppUserModelId
fn extract_app_name(app_id: &str) -> String {
    if app_id.contains("Spotify") {
        return "Spotify".to_string();
    }
    if app_id.contains("ZuneMusic") || app_id.contains("Groove") {
        return "Groove Music".to_string();
    }
    if app_id.contains("VLC") {
        return "VLC".to_string();
    }
    if app_id.contains("Chrome") {
        return "Chrome".to_string();
    }
    if app_id.contains("Edge") || app_id.contains("MSEdge") {
        return "Edge".to_string();
    }
    if app_id.contains("Firefox") {
        return "Firefox".to_string();
    }
    if app_id.contains("iTunes") || app_id.contains("Apple") {
        return "Apple Music".to_string();
    }
    fallback_app_name(app_id)
}

/// A name for an app id no rule above knows. A packaged app's id is
/// `Publisher.Name_hash!App`, and the part after `!` is often the bare word `App`, so the
/// package name is used then: `Vendor.PlayerName_abc123!App` gives `PlayerName`. A path
/// gives its file name without `.exe`. Never the word `App` on its own.
fn fallback_app_name(app_id: &str) -> String {
    let file = app_id.rsplit(['\\', '/']).find(|s| !s.is_empty()).unwrap_or(app_id);
    let (package, entry) = match file.split_once('!') {
        Some((p, e)) => (p, e),
        None => (file, ""),
    };
    let strip = |s: &str| {
        let s = s.trim();
        let s = s.strip_suffix(".exe").or_else(|| s.strip_suffix(".EXE")).unwrap_or(s);
        s.to_string()
    };
    let generic = |s: &str| s.is_empty() || s.eq_ignore_ascii_case("app");
    let entry = strip(entry);
    if !generic(entry.as_str()) && !entry.contains('.') {
        return entry;
    }
    // The package: drop the publisher hash, then the publisher prefix.
    let name = strip(package.split('_').next().unwrap_or(package));
    let name = name.rsplit('.').find(|s| !s.is_empty()).unwrap_or(name.as_str()).to_string();
    if generic(name.as_str()) {
        "Media player".to_string()
    } else {
        name
    }
}

/// The lower case status word `wall2_media` works with.
#[cfg(windows)]
fn status_word(status: GlobalSystemMediaTransportControlsSessionPlaybackStatus) -> &'static str {
    match status {
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing => "playing",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused => "paused",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Stopped => "stopped",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Changing => "changing",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Opened => "opened",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Closed => "closed",
        _ => "unknown",
    }
}

/// A session's app id, cut to the 200 characters the page receives.
#[cfg(windows)]
fn session_app_id(session: &GlobalSystemMediaTransportControlsSession) -> String {
    session.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default().chars().take(200).collect()
}

/// A session's facts for telling it from another session of the same app (see `wall2_media::match_current`).
#[cfg(windows)]
fn session_fingerprint(session: &GlobalSystemMediaTransportControlsSession) -> wall2_media::Fingerprint {
    let status = session
        .GetPlaybackInfo()
        .ok()
        .and_then(|p| p.PlaybackStatus().ok())
        .map(status_word)
        .unwrap_or("unknown");
    let (position_s, end_s) = match session.GetTimelineProperties() {
        Ok(t) => (
            t.Position().map(|d| d.Duration as f64 / 10_000_000.0).unwrap_or(0.0),
            t.EndTime().map(|d| d.Duration as f64 / 10_000_000.0).unwrap_or(0.0),
        ),
        Err(_) => (0.0, 0.0),
    };
    let title = session
        .TryGetMediaPropertiesAsync()
        .ok()
        .and_then(|op| op.get().ok())
        .and_then(|props| props.Title().ok())
        .map(|t| t.to_string())
        .unwrap_or_default();
    wall2_media::Fingerprint { source: session_app_id(session), title, end_s, position_s, status }
}

/// Which listed session Windows calls current. Session objects compare by COM identity in the pinned
/// `windows` crate (`IUnknown` equality: the same pointer, else the same `IUnknown` after a query), so
/// the object `GetCurrentSession` returns is looked up in the list directly. When the manager hands out
/// a different wrapper for the same session, the app id is used, and with several sessions of one app
/// their title, timeline and status decide (`wall2_media::match_current`).
#[cfg(windows)]
fn current_index(
    list: &[GlobalSystemMediaTransportControlsSession],
    current: &GlobalSystemMediaTransportControlsSession,
) -> Option<usize> {
    if let Some(i) = list.iter().position(|s| s == current) {
        return Some(i);
    }
    let id = session_app_id(current);
    let same: Vec<usize> = (0..list.len()).filter(|&i| session_app_id(&list[i]) == id).collect();
    match same.len() {
        0 => None,
        1 => Some(same[0]),
        _ => {
            let facts: Vec<wall2_media::Fingerprint> = same.iter().map(|&i| session_fingerprint(&list[i])).collect();
            wall2_media::match_current(&facts, &session_fingerprint(current)).map(|j| same[j])
        }
    }
}

/// Wall 2: reads every media session and lets `wall2_media::choose` pick the one to show. Returns
/// the session, its key, and whether it plays but has ended (to be reported as paused). None when
/// there is no session to show.
#[cfg(windows)]
fn choose_session(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
) -> Option<(GlobalSystemMediaTransportControlsSession, String, bool)> {
    let sessions: Vec<GlobalSystemMediaTransportControlsSession> = manager.GetSessions().ok()?.into_iter().collect();
    let current = manager.GetCurrentSession().ok().and_then(|c| current_index(&sessions, &c));
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);
    let sources: Vec<String> = sessions.iter().map(session_app_id).collect();
    let keys = wall2_media::session_keys(&sources);
    let mut cands = Vec::new();
    for (i, session) in sessions.iter().enumerate() {
        let status = session
            .GetPlaybackInfo()
            .ok()
            .and_then(|p| p.PlaybackStatus().ok())
            .map(status_word)
            .unwrap_or("unknown");
        let (position_s, end_s, since) = match session.GetTimelineProperties() {
            Ok(t) => (
                t.Position().map(|d| d.Duration as f64 / 10_000_000.0).unwrap_or(0.0),
                t.EndTime().map(|d| d.Duration as f64 / 10_000_000.0).unwrap_or(0.0),
                t.LastUpdatedTime()
                    .map(|d| wall2_media::since_update_s(d.UniversalTime, now))
                    .unwrap_or(0.0),
            ),
            Err(_) => (0.0, 0.0, 0.0),
        };
        cands.push(wall2_media::Candidate {
            source: sources[i].clone(),
            key: keys[i].clone(),
            status,
            position_s,
            end_s,
            since_update_s: since,
            current: current == Some(i),
        });
    }
    let (picked, _) = wall2_media::choose(&cands);
    let picked = picked?;
    let key = keys[picked.index].clone();
    sessions.into_iter().nth(picked.index).map(|s| (s, key, picked.ended))
}

/// The session a media command acts on. From Wall 2 the session with this key, else the first with
/// this app id, when one is given and still exists (`wall2_media::resolve`); from any other window,
/// Windows' current session. An explicit Wall 2 target that is gone is refused.
#[cfg(windows)]
fn session_for(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
    window_label: &str,
    session_key: Option<&str>,
    source_id: Option<&str>,
) -> Result<GlobalSystemMediaTransportControlsSession, String> {
    if wall2_media::honour_keys(window_label) {
        let sessions: Vec<GlobalSystemMediaTransportControlsSession> = manager.GetSessions()
            .map(|list| list.into_iter().collect()).unwrap_or_default();
        let sources: Vec<String> = sessions.iter().map(session_app_id).collect();
        let keys = wall2_media::session_keys(&sources);
        match wall2_media::target(window_label, &keys, &sources, session_key, source_id) {
            wall2_media::Target::Found(i) => return sessions.get(i).cloned().ok_or_else(|| "gone".into()),
            wall2_media::Target::Gone => return Err("gone".into()),
            wall2_media::Target::Current => {}
        }
    }
    manager.GetCurrentSession().map_err(|e| e.to_string())
}

/// Read album art thumbnail and return as base64
#[cfg(windows)]
fn read_thumbnail_sync(
    thumbnail_ref: &windows::Storage::Streams::IRandomAccessStreamReference,
) -> Option<(String, String)> {
    use windows::Storage::Streams::DataReader;

    let stream = thumbnail_ref.OpenReadAsync().ok()?.get().ok()?;
    let size = stream.Size().ok()?;
    if !wall2_media::thumbnail_size_ok(size) {
        return None;
    }
    let size = size as u32;

    let reader = DataReader::CreateDataReader(&stream).ok()?;
    reader.LoadAsync(size).ok()?.get().ok()?;

    let mut buffer = vec![0u8; size as usize];
    reader.ReadBytes(&mut buffer).ok()?;

    let content_type = wall2_media::thumbnail_ok(size as u64, &buffer)?;
    Some((BASE64.encode(&buffer), content_type.to_string()))
}

/// Last track whose artwork was delivered to the legacy window.
/// Shared snapshots retain full artwork; suppression belongs to each caller.
static LAST_ART_TRACK_KEY: Mutex<Option<String>> = Mutex::new(None);

/// Get current now playing information from Windows Media Session (async to avoid blocking main thread)
///
/// `art_for` is the `art_key` of the art the caller already holds (Wall 2 sends it). With
/// it, the art is skipped only while it matches the current track, whatever other callers
/// did. Without it (the first wall), the shared last-sent key decides, as before.
#[cfg(windows)]
#[tauri::command]
async fn get_now_playing(window: tauri::WebviewWindow, art_for: Option<String>) -> Result<NowPlayingInfo, String> {
    static READ: wall2_media::BoundedRead<(bool, NowPlayingInfo)> = wall2_media::BoundedRead::new();
    let wall2 = window.label() == WALL2_LABEL;
    tauri::async_runtime::spawn_blocking(move || {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(4);
        let mut info = loop {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            if remaining.is_zero() { return Err("timed out".into()); }
            let (mode, info) = wall2_media::run_bounded(move || (wall2, read_now_playing_sync(wall2)), remaining, &READ)?;
            // Different window modes wait for the worker, then read their own selected session.
            if mode == wall2 { break info; }
        };
        let unchanged = info.art_key.as_ref().is_some_and(|key| match art_for.as_deref() {
            Some(held) => held == key,
            None => LAST_ART_TRACK_KEY.lock().map(|last| last.as_ref() == Some(key)).unwrap_or(false),
        });
        if unchanged {
            info.art_unchanged = true;
            info.album_art_base64 = None;
            info.album_art_mime = None;
        }
        if art_for.is_none() {
            if let Ok(mut last) = LAST_ART_TRACK_KEY.lock() { *last = info.art_key.clone(); }
        }
        Ok(info)
    }).await.map_err(|_| "worker failed".to_string())?
}

/// One full snapshot, shared before each caller decides whether it already holds the art.
#[cfg(windows)]
fn read_now_playing_sync(wall2: bool) -> NowPlayingInfo {
        static ART_CACHE: Mutex<Option<(String, String, String)>> = Mutex::new(None);
        // Try to get session manager
        let manager = match GlobalSystemMediaTransportControlsSessionManager::RequestAsync() {
            Ok(async_op) => match async_op.get() {
                Ok(m) => m,
                Err(_) => return NowPlayingInfo::default(),
            },
            Err(_) => return NowPlayingInfo::default(),
        };

        // Get the session to show: the one that really plays on Wall 2, else the current one.
        let mut ended = false;
        let mut session_key = None;
        let chosen = if wall2 {
            choose_session(&manager).map(|(s, k, e)| {
                ended = e;
                session_key = Some(k);
                s
            })
        } else {
            manager.GetCurrentSession().ok()
        };
        let session = match chosen {
            Some(s) => s,
            None => {
                // A later session must fetch its own artwork, even if its track key repeats.
                if let Ok(mut cache) = ART_CACHE.lock() { *cache = None; }
                return NowPlayingInfo::default();
            }
        };

        let mut info = NowPlayingInfo::default();

        info.ended = ended;
        info.session_key = session_key;
        // Get source app
        if let Ok(app_id) = session.SourceAppUserModelId() {
            let app_id = app_id.to_string();
            info.source_app = Some(extract_app_name(&app_id));
            if !app_id.is_empty() {
                info.source_app_id = Some(app_id.chars().take(200).collect());
            }
        }

        // Get playback info (includes shuffle and repeat)
        if let Ok(playback_info) = session.GetPlaybackInfo() {
            if let Ok(status) = playback_info.PlaybackStatus() {
                info.playback_status = convert_playback_status(status);
            }
            // Whether the session accepts a position, shuffle or repeat change (false when unreadable)
            let controls = playback_info.Controls().ok();
            info.can_seek = controls.as_ref().and_then(|c| c.IsPlaybackPositionEnabled().ok()).unwrap_or(false);
            info.can_shuffle = controls.as_ref().and_then(|c| c.IsShuffleEnabled().ok()).unwrap_or(false);
            info.can_repeat = controls.as_ref().and_then(|c| c.IsRepeatEnabled().ok()).unwrap_or(false);
            // Get shuffle state
            if let Ok(shuffle_result) = playback_info.IsShuffleActive() {
                if let Ok(shuffle) = shuffle_result.Value() {
                    info.shuffle_active = Some(shuffle);
                }
            }
            // Get repeat mode
            if let Ok(repeat_result) = playback_info.AutoRepeatMode() {
                if let Ok(repeat) = repeat_result.Value() {
                    info.repeat_mode = Some(match repeat {
                        MediaPlaybackAutoRepeatMode::Track => RepeatMode::Track,
                        MediaPlaybackAutoRepeatMode::List => RepeatMode::List,
                        _ => RepeatMode::None,
                    });
                }
            }
        }

        // Get timeline info
        if let Ok(timeline) = session.GetTimelineProperties() {
            if let Ok(pos) = timeline.Position() {
                info.position_seconds = Some(pos.Duration as f64 / 10_000_000.0);
            }
            if let Ok(end) = timeline.EndTime() {
                info.duration_seconds = Some(end.Duration as f64 / 10_000_000.0);
            }
        }

        // Get media properties
        if let Ok(props_async) = session.TryGetMediaPropertiesAsync() {
            if let Ok(props) = props_async.get() {
                if let Ok(title) = props.Title() {
                    let title_str = title.to_string();
                    if !title_str.is_empty() {
                        info.title = Some(title_str);
                    }
                }
                if let Ok(artist) = props.Artist() {
                    let artist_str = artist.to_string();
                    if !artist_str.is_empty() {
                        info.artist = Some(artist_str);
                    }
                }
                if let Ok(album) = props.AlbumTitle() {
                    let album_str = album.to_string();
                    if !album_str.is_empty() {
                        info.album = Some(album_str);
                    }
                }

                // Keep bounded artwork bytes for the unchanged track so every concurrent
                // reader can get a complete snapshot without another stream read.
                let track_key = format!(
                    "{}|{}|{}|{}",
                    info.title.as_deref().unwrap_or(""),
                    info.artist.as_deref().unwrap_or(""),
                    info.album.as_deref().unwrap_or(""),
                    info.source_app.as_deref().unwrap_or("")
                );
                let cached = ART_CACHE.lock().ok().and_then(|cache| cache.as_ref()
                    .filter(|(key, _, _)| key == &track_key).map(|(_, data, mime)| (data.clone(), mime.clone())));
                let art = cached.or_else(|| props.Thumbnail().ok().and_then(|thumbnail| read_thumbnail_sync(&thumbnail)));
                if let Some((data, mime)) = art {
                    if let Ok(mut cache) = ART_CACHE.lock() { *cache = Some((track_key.clone(), data.clone(), mime.clone())); }
                    info.album_art_base64 = Some(data);
                    info.album_art_mime = Some(mime);
                } else if let Ok(mut cache) = ART_CACHE.lock() { *cache = None; }
                info.art_key = Some(track_key);
            }
        }

        // A session that plays but has ended is reported as paused (Wall 2 only; `ended` is
        // never set for the first wall).
        if info.ended {
            info.playback_status = PlaybackStatus::Paused;
        }

        info
}

/// Wall 2: the title and artist of every media session on this PC that plays (not only the one
/// `get_now_playing` shows), at most `wall2_media::PLAYING_MAX`. The one-source rule uses it to see
/// whether Spotify plays here while a wall video is the current session.
#[tauri::command]
async fn wall2_media_playing(window: tauri::WebviewWindow) -> Result<Vec<wall2_media::PlayingSession>, String> {
    wall2_meet::require_wall2(window.label())?;
    static READ: wall2_media::BoundedRead<Vec<wall2_media::PlayingSession>> = wall2_media::BoundedRead::new();
    tauri::async_runtime::spawn_blocking(|| {
        wall2_media::run_bounded(read_playing_sync, std::time::Duration::from_secs(4), &READ)
    }).await.map_err(|_| "worker failed".to_string())?
}

/// Every session that plays, read from Windows' media session manager.
#[cfg(windows)]
fn read_playing_sync() -> Vec<wall2_media::PlayingSession> {
    let Some(manager) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync().ok().and_then(|a| a.get().ok()) else {
        return Vec::new();
    };
    let sessions: Vec<GlobalSystemMediaTransportControlsSession> = manager.GetSessions()
        .map(|list| list.into_iter().collect()).unwrap_or_default();
    let playing = wall2_media::playing_only(&sessions, |session| {
        session.GetPlaybackInfo().ok().and_then(|p| p.PlaybackStatus().ok()).map(status_word).unwrap_or("unknown")
    });
    // Start every property read first, then wait on all of them against one shared deadline: one slow
    // app costs only its own entry, never the whole list.
    let ops: Vec<_> = playing.iter().map(|session| session.TryGetMediaPropertiesAsync().ok()).collect();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    let reads = ops.into_iter().map(|op| {
        let op = op?;
        loop {
            match op.Status() {
                Ok(windows::Foundation::AsyncStatus::Started) => {
                    if std::time::Instant::now() >= deadline { return None; }
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                Ok(windows::Foundation::AsyncStatus::Completed) => break,
                _ => return None,
            }
        }
        let props = op.GetResults().ok()?;
        let title = props.Title().ok().map(|t| t.to_string()).unwrap_or_default();
        let artist = props.Artist().ok().map(|a| a.to_string()).unwrap_or_default();
        Some((title, artist))
    }).collect();
    wall2_media::finish_playing(reads)
}

/// Not Windows: no media sessions.
#[cfg(not(windows))]
fn read_playing_sync() -> Vec<wall2_media::PlayingSession> {
    Vec::new()
}

/// Toggle play/pause (async to avoid blocking main thread)
#[cfg(windows)]
#[tauri::command]
async fn media_play_pause(window: tauri::WebviewWindow, session_key: Option<String>, source_id: Option<String>) -> Result<(), String> {
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let session = session_for(&manager, &label, session_key.as_deref(), source_id.as_deref())?;
        session
            .TryTogglePlayPauseAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Skip to next track (async to avoid blocking main thread)
#[cfg(windows)]
#[tauri::command]
async fn media_next(window: tauri::WebviewWindow, session_key: Option<String>, source_id: Option<String>) -> Result<(), String> {
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let session = session_for(&manager, &label, session_key.as_deref(), source_id.as_deref())?;
        session
            .TrySkipNextAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Skip to previous track (async to avoid blocking main thread)
#[cfg(windows)]
#[tauri::command]
async fn media_previous(window: tauri::WebviewWindow, session_key: Option<String>, source_id: Option<String>) -> Result<(), String> {
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let session = session_for(&manager, &label, session_key.as_deref(), source_id.as_deref())?;
        session
            .TrySkipPreviousAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A seek position in 100-nanosecond ticks: a NaN or negative position becomes zero.
fn seek_ticks(position_seconds: f64) -> i64 {
    if !position_seconds.is_finite() || position_seconds < 0.0 {
        return 0;
    }
    (position_seconds * 10_000_000.0) as i64
}

/// Seek to a specific position in seconds (async to avoid blocking main thread)
#[cfg(windows)]
#[tauri::command]
async fn media_seek(window: tauri::WebviewWindow, position_seconds: f64, session_key: Option<String>, source_id: Option<String>) -> Result<bool, String> {
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let session = session_for(&manager, &label, session_key.as_deref(), source_id.as_deref())?;

        // Convert seconds to 100-nanosecond intervals (TimeSpan duration)
        let position = TimeSpan { Duration: seek_ticks(position_seconds) };

        // Whether the session took the new position (some players refuse)
        session
            .TryChangePlaybackPositionAsync(position.Duration)
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The shuffle `media_toggle_shuffle` asks for: `on` when the caller names one (Wall 2 sends what its button
/// shows, so two quick presses never read a state the app has not reported yet), else the flip of `current`.
fn shuffle_target(on: Option<bool>, current: bool) -> bool {
    on.unwrap_or(!current)
}

/// Toggle shuffle mode, or set it to `on` when given (async to avoid blocking main thread)
#[cfg(windows)]
#[tauri::command]
async fn media_toggle_shuffle(window: tauri::WebviewWindow, on: Option<bool>, session_key: Option<String>, source_id: Option<String>) -> Result<bool, String> {
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let session = session_for(&manager, &label, session_key.as_deref(), source_id.as_deref())?;

        // Get current shuffle state
        let playback_info = session.GetPlaybackInfo().map_err(|e| e.to_string())?;
        let current_shuffle = playback_info
            .IsShuffleActive()
            .ok()
            .and_then(|r| r.Value().ok())
            .unwrap_or(false);

        // Toggle it (or set the asked state)
        let new_shuffle = shuffle_target(on, current_shuffle);
        session
            .TryChangeShuffleActiveAsync(new_shuffle)
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        Ok(new_shuffle)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Set repeat mode (async to avoid blocking main thread)
/// mode: "none", "track", or "list"
#[cfg(windows)]
#[tauri::command]
async fn media_set_repeat_mode(window: tauri::WebviewWindow, mode: String, session_key: Option<String>, source_id: Option<String>) -> Result<(), String> {
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let session = session_for(&manager, &label, session_key.as_deref(), source_id.as_deref())?;

        let repeat_mode = match mode.to_lowercase().as_str() {
            "track" => MediaPlaybackAutoRepeatMode::Track,
            "list" => MediaPlaybackAutoRepeatMode::List,
            _ => MediaPlaybackAutoRepeatMode::None,
        };

        session
            .TryChangeAutoRepeatModeAsync(repeat_mode)
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Cycle through repeat modes: none -> list -> track -> none
#[cfg(windows)]
#[tauri::command]
async fn media_cycle_repeat(window: tauri::WebviewWindow, session_key: Option<String>, source_id: Option<String>) -> Result<String, String> {
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        let session = session_for(&manager, &label, session_key.as_deref(), source_id.as_deref())?;

        // Get current repeat mode
        let playback_info = session.GetPlaybackInfo().map_err(|e| e.to_string())?;
        let current_mode = playback_info
            .AutoRepeatMode()
            .ok()
            .and_then(|r| r.Value().ok())
            .unwrap_or(MediaPlaybackAutoRepeatMode::None);

        // Cycle to next mode: none -> list -> track -> none
        let (new_mode, mode_name) = match current_mode {
            MediaPlaybackAutoRepeatMode::None => (MediaPlaybackAutoRepeatMode::List, "list"),
            MediaPlaybackAutoRepeatMode::List => (MediaPlaybackAutoRepeatMode::Track, "track"),
            MediaPlaybackAutoRepeatMode::Track => (MediaPlaybackAutoRepeatMode::None, "none"),
            _ => (MediaPlaybackAutoRepeatMode::None, "none"),
        };

        session
            .TryChangeAutoRepeatModeAsync(new_mode)
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        Ok(mode_name.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ================================================================
// RECENT FILES - Windows Recent Folder Access
// ================================================================

/// Recent file info for frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentFileInfo {
    pub name: String,
    pub path: String,
    pub modified: String,
}

/// Resolve a .lnk shortcut to its target path
/// Resolved-shortcut cache, keyed by .lnk path and its modification time.
///
/// get_recent_files polls every 30s and resolved up to 30 shortcuts each time,
/// with a full CoCreateInstance(ShellLink) + IPersistFile::Load per shortcut.
/// The Recent folder barely changes between polls, so a target is re-resolved
/// only when that .lnk's mtime moves.
static SHORTCUT_CACHE: Mutex<
    Option<std::collections::HashMap<(PathBuf, std::time::SystemTime), PathBuf>>,
> = Mutex::new(None);

#[cfg(windows)]
fn resolve_shortcut_cached(
    lnk_path: &std::path::Path,
    modified: std::time::SystemTime,
) -> Option<PathBuf> {
    let key = (lnk_path.to_path_buf(), modified);

    if let Ok(guard) = SHORTCUT_CACHE.lock() {
        if let Some(map) = guard.as_ref() {
            if let Some(hit) = map.get(&key) {
                return Some(hit.clone());
            }
        }
    }

    let resolved = resolve_shortcut(lnk_path);

    // Only successful resolutions are cached. A failure is often transient (the
    // target lives on a disconnected network share or removable drive), and
    // caching the miss would suppress the retry until that .lnk's mtime changed
    // - the uncached original retried on every 30s poll.
    if let Some(ref path) = resolved {
        if let Ok(mut guard) = SHORTCUT_CACHE.lock() {
            let map = guard.get_or_insert_with(std::collections::HashMap::new);
            // Bound growth: the Recent folder churns, and stale (path, mtime)
            // keys are never revisited. A simple size cap keeps this from
            // growing without limit over a long session.
            if map.len() > 512 {
                map.clear();
            }
            map.insert(key, path.clone());
        }
    }

    resolved
}

#[cfg(windows)]
fn resolve_shortcut(lnk_path: &std::path::Path) -> Option<PathBuf> {
    unsafe {
        // COM init is per-thread and idempotent (returns S_FALSE when the
        // apartment already exists), so this is cheap on the reused
        // spawn_blocking pool threads.
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

        // Create ShellLink instance
        let shell_link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_ALL).ok()?;
        let persist_file: IPersistFile = shell_link.cast().ok()?;

        // Convert path to wide string
        let wide_path: Vec<u16> = lnk_path
            .to_string_lossy()
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        // Load the shortcut file
        persist_file
            .Load(PCWSTR(wide_path.as_ptr()), STGM_READ)
            .ok()?;

        // Get the target path using the correct API
        let mut target_path = [0u16; 260];
        let mut find_data: WIN32_FIND_DATAW = std::mem::zeroed();
        shell_link
            .GetPath(&mut target_path, &mut find_data, 0)
            .ok()?;

        // Convert to String
        let end = target_path
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(target_path.len());
        let path_string = String::from_utf16_lossy(&target_path[..end]);

        if path_string.is_empty() {
            None
        } else {
            Some(PathBuf::from(path_string))
        }
    }
}

/// Get recent files from Windows Recent folder
#[cfg(windows)]
#[tauri::command]
async fn get_recent_files(limit: Option<usize>) -> Vec<RecentFileInfo> {
    let limit = limit.unwrap_or(15);

    tauri::async_runtime::spawn_blocking(move || read_recent_files(limit))
        .await
        .unwrap_or_default()
}

/// The Recent folder's shortcuts resolved to existing files, newest first, at most `limit`.
/// Shared by the old app's `get_recent_files` and the Wall 2 Shelf's `wall2_recent_files`.
#[cfg(windows)]
pub(crate) fn read_recent_files(limit: usize) -> Vec<RecentFileInfo> {
    {
        let mut files = Vec::new();

        // Get Recent folder path
        let recent_path = dirs::data_local_dir()
            .map(|p| {
                p.join("..")
                    .join("Roaming")
                    .join("Microsoft")
                    .join("Windows")
                    .join("Recent")
            })
            .or_else(|| {
                std::env::var("APPDATA").ok().map(|p| {
                    PathBuf::from(p)
                        .join("Microsoft")
                        .join("Windows")
                        .join("Recent")
                })
            });

        let recent_path = match recent_path {
            Some(p) => p,
            None => return files,
        };

        // Read directory entries
        let entries: Vec<_> = match fs::read_dir(&recent_path) {
            Ok(entries) => entries.filter_map(|e| e.ok()).collect(),
            Err(_) => return files,
        };

        // Collect .lnk files with metadata
        let mut lnk_files: Vec<(PathBuf, std::time::SystemTime)> = entries
            .iter()
            .filter_map(|entry| {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) == Some("lnk") {
                    entry
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .map(|modified| (path, modified))
                } else {
                    None
                }
            })
            .collect();

        // Sort by modification time (newest first)
        lnk_files.sort_by(|a, b| b.1.cmp(&a.1));

        // Resolve shortcuts and build result
        for (lnk_path, modified) in lnk_files.into_iter().take(limit * 2) {
            if let Some(target_path) = resolve_shortcut_cached(&lnk_path, modified) {
                // Skip if target doesn't exist or is a directory
                if !target_path.exists() || target_path.is_dir() {
                    continue;
                }

                let name = target_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("Unknown")
                    .to_string();

                // Format modified time
                let modified_str = modified
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| {
                        let secs = d.as_secs() as i64;
                        chrono_lite_format(secs)
                    })
                    .unwrap_or_else(|_| String::new());

                files.push(RecentFileInfo {
                    name,
                    path: target_path.to_string_lossy().to_string(),
                    modified: modified_str,
                });

                if files.len() >= limit {
                    break;
                }
            }
        }

        files
    }
}

/// Not Windows: no Recent Files folder to read.
#[cfg(not(windows))]
pub(crate) fn read_recent_files(_limit: usize) -> Vec<RecentFileInfo> {
    Vec::new()
}

/// Simple date formatting without external crate
fn chrono_lite_format(unix_secs: i64) -> String {
    // Convert unix timestamp to ISO 8601 format
    let days_since_epoch = unix_secs / 86400;
    let time_of_day = unix_secs % 86400;

    // Calculate date components (simplified algorithm)
    let z = days_since_epoch + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };

    let hours = time_of_day / 3600;
    let minutes = (time_of_day % 3600) / 60;
    let seconds = time_of_day % 60;

    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        y, m, d, hours, minutes, seconds
    )
}

/// Open Windows Task Manager
#[tauri::command]
async fn open_task_manager() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        std::process::Command::new("taskmgr")
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Open a file using the system default application
#[tauri::command]
async fn open_file(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    old_window_only(window.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Copy a file to the Windows clipboard (like right-click -> Copy in Explorer)
#[cfg(windows)]
#[tauri::command]
async fn copy_file_to_clipboard(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    old_window_only(window.label())?;
    tauri::async_runtime::spawn_blocking(move || copy_path_hdrop(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Put one file on the clipboard as a file (CF_HDROP). Shared by the old app's command above
/// and the Wall 2 captures copy, which passes only a path it took from ShareX's history.
#[cfg(windows)]
pub(crate) fn copy_path_hdrop(path: &str) -> Result<(), String> {
    use std::ptr;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::Foundation::GlobalFree;
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::CF_HDROP;

    unsafe {
        // DROPFILES structure header (20 bytes) + file path (wide) + double null terminator
        let wide_path: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        let path_bytes = wide_path.len() * 2;

        // DROPFILES structure: 20 bytes header + path + null terminator
        let total_size = 20 + path_bytes + 2; // +2 for final null terminator

        // Allocate global memory
        let hglobal = GlobalAlloc(GMEM_MOVEABLE, total_size)
            .map_err(|e| format!("GlobalAlloc failed: {}", e))?;

        let ptr = GlobalLock(hglobal) as *mut u8;
        if ptr.is_null() {
            let _ = GlobalFree(hglobal);
            return Err("GlobalLock failed".to_string());
        }

        // Fill DROPFILES structure
        // pFiles offset (4 bytes) - offset to file list
        *(ptr as *mut u32) = 20;
        // pt.x (4 bytes)
        *(ptr.add(4) as *mut i32) = 0;
        // pt.y (4 bytes)
        *(ptr.add(8) as *mut i32) = 0;
        // fNC (4 bytes)
        *(ptr.add(12) as *mut u32) = 0;
        // fWide (4 bytes) - TRUE for Unicode
        *(ptr.add(16) as *mut u32) = 1;

        // Copy wide string path after header
        ptr::copy_nonoverlapping(wide_path.as_ptr() as *const u8, ptr.add(20), path_bytes);

        // Double null terminator at end
        *(ptr.add(20 + path_bytes) as *mut u16) = 0;

        GlobalUnlock(hglobal).ok();

        // Open clipboard and set data
        if OpenClipboard(None).is_err() {
            let _ = GlobalFree(hglobal);
            return Err("Failed to open clipboard".to_string());
        }

        let _ = EmptyClipboard();

        let result = SetClipboardData(
            CF_HDROP.0 as u32,
            windows::Win32::Foundation::HANDLE(hglobal.0),
        );

        let _ = CloseClipboard();

        if result.is_err() {
            // The system took no ownership, so the block is still ours to free.
            let _ = GlobalFree(hglobal);
            return Err("Failed to set clipboard data".to_string());
        }

        Ok(())
    }
}

/// Open File Explorer showing the folder containing a file, centered on main monitor
#[cfg(windows)]
#[tauri::command]
async fn open_folder_in_explorer(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    old_window_only(window.label())?;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
    };
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindowTextW,
        GetWindowThreadProcessId, IsWindowVisible, SetForegroundWindow, SetWindowPos, ShowWindow,
        HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_RESTORE, SW_SHOW,
    };

    tauri::async_runtime::spawn_blocking(move || {
        // Get parent folder path
        let file_path = std::path::Path::new(&path);
        let folder_path = file_path
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| path.clone());

        // Open explorer with /select to highlight the file
        std::process::Command::new("explorer.exe")
            .args(["/select,", &path])
            .spawn()
            .map_err(|e| e.to_string())?;

        // Wait for window to appear
        std::thread::sleep(std::time::Duration::from_millis(800));

        // Find the new Explorer window
        static mut FOUND_HWND: Option<HWND> = None;
        static mut SEARCH_PATH: String = String::new();

        unsafe {
            FOUND_HWND = None;
            SEARCH_PATH = folder_path.clone();
        }

        unsafe extern "system" fn explorer_enum_callback(hwnd: HWND, _: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool() {
                return BOOL(1);
            }
            let mut title = [0u16; 512];
            let len = GetWindowTextW(hwnd, &mut title);
            if len > 0 {
                let title_str = String::from_utf16_lossy(&title[..len as usize]);
                // Explorer windows show folder name in title
                let folder_name = std::path::Path::new(&SEARCH_PATH)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default();
                if !folder_name.is_empty() && title_str.contains(&folder_name) {
                    FOUND_HWND = Some(hwnd);
                    return BOOL(0);
                }
            }
            BOOL(1)
        }

        unsafe {
            let _ = EnumWindows(Some(explorer_enum_callback), LPARAM(0));
        }

        if let Some(hwnd) = unsafe { FOUND_HWND } {
            unsafe {
                // Get primary monitor (at point 0,0)
                let monitor = MonitorFromPoint(
                    windows::Win32::Foundation::POINT { x: 0, y: 0 },
                    MONITOR_DEFAULTTOPRIMARY,
                );
                let mut monitor_info = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };

                if GetMonitorInfoW(monitor, &mut monitor_info).as_bool() {
                    // Center on primary monitor with a reasonable size
                    let work_width = monitor_info.rcWork.right - monitor_info.rcWork.left;
                    let work_height = monitor_info.rcWork.bottom - monitor_info.rcWork.top;
                    let window_width = 900;
                    let window_height = 600;
                    let x = monitor_info.rcWork.left + (work_width / 2) - (window_width / 2);
                    let y = monitor_info.rcWork.top + (work_height / 2) - (window_height / 2);

                    // Position the window
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        x,
                        y,
                        window_width,
                        window_height,
                        SWP_SHOWWINDOW,
                    );

                    // Attach to foreground thread to allow focus stealing
                    let foreground_hwnd = GetForegroundWindow();
                    let foreground_thread = GetWindowThreadProcessId(foreground_hwnd, None);
                    let current_thread = GetCurrentThreadId();

                    if foreground_thread != current_thread {
                        let _ = AttachThreadInput(current_thread, foreground_thread, true);
                    }

                    // Force to front
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                    let _ = ShowWindow(hwnd, SW_SHOW);
                    let _ = BringWindowToTop(hwnd);
                    let _ = SetForegroundWindow(hwnd);

                    // Detach thread input
                    if foreground_thread != current_thread {
                        let _ = AttachThreadInput(current_thread, foreground_thread, false);
                    }

                    // Remove topmost flag so it behaves normally after
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_NOTOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOACTIVATE
                            | windows::Win32::UI::WindowsAndMessaging::SWP_NOMOVE
                            | windows::Win32::UI::WindowsAndMessaging::SWP_NOSIZE,
                    );
                }
            }
        }

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Open volume mixer on specified monitor with configurable size
#[cfg(windows)]
#[tauri::command]
async fn open_volume_mixer(
    monitor: Option<u32>,
    width: Option<i32>,
    height: Option<i32>,
) -> Result<(), String> {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, IsWindowVisible, SetWindowPos, HWND_TOP, SWP_SHOWWINDOW,
    };

    // Default: monitor 1 (primary), 230x65
    let target_monitor_num = monitor.unwrap_or(1) as usize;
    let window_width = width.unwrap_or(230);
    let window_height = height.unwrap_or(65);

    println!(
        "[VolumeMixer] Requested: monitor={}, width={}, height={}",
        target_monitor_num, window_width, window_height
    );

    tauri::async_runtime::spawn_blocking(move || {
        // Launch SndVol.exe
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "SndVol.exe"])
            .spawn()
            .map_err(|e| e.to_string())?;

        unsafe {
            // Find Volume Mixer window by enumerating all windows (with retries)
            static mut FOUND_HWND: Option<HWND> = None;

            unsafe extern "system" fn enum_callback(hwnd: HWND, _: LPARAM) -> BOOL {
                if !IsWindowVisible(hwnd).as_bool() {
                    return BOOL(1); // Continue
                }
                let mut title = [0u16; 256];
                let len = GetWindowTextW(hwnd, &mut title);
                if len > 0 {
                    let title_str = String::from_utf16_lossy(&title[..len as usize]);
                    // Match both "Volume Mixer" and "Volume mixer" (Windows 11 variant)
                    if title_str.to_lowercase().contains("volume mixer") {
                        println!("[VolumeMixer] Found window: '{}'", title_str);
                        FOUND_HWND = Some(hwnd);
                        return BOOL(0); // Stop enumeration
                    }
                }
                BOOL(1) // Continue
            }

            // Retry up to 10 times with 200ms delay (2 seconds total)
            for attempt in 1..=10 {
                std::thread::sleep(std::time::Duration::from_millis(200));
                FOUND_HWND = None;
                let _ = EnumWindows(Some(enum_callback), LPARAM(0));
                if FOUND_HWND.is_some() {
                    println!("[VolumeMixer] Found on attempt {}", attempt);
                    break;
                }
            }

            if let Some(hwnd) = FOUND_HWND {
                println!("[VolumeMixer] Found Volume Mixer window: {:?}", hwnd);
                // Enumerate monitors
                static mut MONITOR_LIST: Vec<HMONITOR> = Vec::new();
                MONITOR_LIST.clear();

                unsafe extern "system" fn volume_mixer_monitor_callback(
                    hmonitor: HMONITOR,
                    _hdc: HDC,
                    _lprect: *mut RECT,
                    _lparam: LPARAM,
                ) -> BOOL {
                    MONITOR_LIST.push(hmonitor);
                    BOOL(1) // Continue
                }

                let _ =
                    EnumDisplayMonitors(None, None, Some(volume_mixer_monitor_callback), LPARAM(0));

                println!("[VolumeMixer] Found {} monitors", MONITOR_LIST.len());

                // Find PRIMARY monitor (not by index - by MONITORINFOF_PRIMARY flag)
                let mut primary_monitor: Option<HMONITOR> = None;
                for (idx, &mon) in MONITOR_LIST.iter().enumerate() {
                    let mut mi = MONITORINFO {
                        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                        ..Default::default()
                    };
                    if GetMonitorInfoW(mon, &mut mi).as_bool() {
                        let is_primary = mi.dwFlags & 1 != 0; // MONITORINFOF_PRIMARY = 1
                        println!(
                            "[VolumeMixer] Monitor {}: work area ({},{}) to ({},{}) primary={}",
                            idx + 1,
                            mi.rcWork.left,
                            mi.rcWork.top,
                            mi.rcWork.right,
                            mi.rcWork.bottom,
                            is_primary
                        );
                        if is_primary && target_monitor_num == 1 {
                            primary_monitor = Some(mon);
                        }
                    }
                }

                // Use primary monitor if requested (monitor=1), otherwise use index
                let target_monitor = if target_monitor_num == 1 {
                    if let Some(pm) = primary_monitor {
                        println!("[VolumeMixer] Using PRIMARY monitor");
                        pm
                    } else if !MONITOR_LIST.is_empty() {
                        println!("[VolumeMixer] Primary not found, falling back to first");
                        MONITOR_LIST[0]
                    } else {
                        println!("[VolumeMixer] No monitors found!");
                        return Ok(());
                    }
                } else {
                    let monitor_index = target_monitor_num - 1;
                    if monitor_index < MONITOR_LIST.len() {
                        MONITOR_LIST[monitor_index]
                    } else if !MONITOR_LIST.is_empty() {
                        MONITOR_LIST[0]
                    } else {
                        return Ok(());
                    }
                };

                let mut monitor_info = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };

                if GetMonitorInfoW(target_monitor, &mut monitor_info).as_bool() {
                    // Center on target monitor
                    let work_width = monitor_info.rcWork.right - monitor_info.rcWork.left;
                    let work_height = monitor_info.rcWork.bottom - monitor_info.rcWork.top;
                    let x = monitor_info.rcWork.left + (work_width / 2) - (window_width / 2);
                    let y = monitor_info.rcWork.top + (work_height / 2) - (window_height / 2);

                    println!(
                        "[VolumeMixer] Positioning window at ({}, {}) with size {}x{}",
                        x, y, window_width, window_height
                    );

                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOP,
                        x,
                        y,
                        window_width,
                        window_height,
                        SWP_SHOWWINDOW,
                    );
                }
            } else {
                println!("[VolumeMixer] Volume Mixer window NOT found after 500ms wait");
            }
        }

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Bring Outlook desktop app to front (no repositioning, no URL opening)
#[cfg(windows)]
#[tauri::command]
async fn open_in_outlook(_url: String) -> Result<(), String> {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    tauri::async_runtime::spawn_blocking(move || {
        unsafe {
            // Find existing Outlook window
            static mut OUTLOOK_HWND: Option<HWND> = None;
            OUTLOOK_HWND = None;

            unsafe extern "system" fn find_outlook(hwnd: HWND, _: LPARAM) -> BOOL {
                if !IsWindowVisible(hwnd).as_bool() {
                    return BOOL(1);
                }
                let mut title = [0u16; 256];
                let len = GetWindowTextW(hwnd, &mut title);
                if len > 0 {
                    let title_str = String::from_utf16_lossy(&title[..len as usize]);
                    // New Outlook window titles contain "Outlook"
                    if title_str.contains("Outlook") && title_str.len() > 10 {
                        OUTLOOK_HWND = Some(hwnd);
                        return BOOL(0);
                    }
                }
                BOOL(1)
            }

            let _ = EnumWindows(Some(find_outlook), LPARAM(0));

            // If Outlook window exists, just bring it to front
            if let Some(hwnd) = OUTLOOK_HWND {
                println!("Found Outlook window, bringing to front");
                let _ = ShowWindow(hwnd, SW_RESTORE);
                let _ = SetForegroundWindow(hwnd);
            } else {
                // No Outlook window found, launch Outlook (without URL)
                println!("No Outlook window found, launching Outlook");
                let _ = std::process::Command::new("cmd")
                    .args(["/C", "start", "ms-outlook:"])
                    .spawn();
            }
        }

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Open a URL in Microsoft Edge as a popup-style window
#[tauri::command]
async fn open_edge_popup(url: String, width: i32, height: i32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Launch Edge with --app flag for popup-style window and specific size
        let result = std::process::Command::new("cmd")
            .args([
                "/C",
                "start",
                "msedge",
                &format!("--app={}", url),
                &format!("--window-size={},{}", width, height),
                "--new-window",
            ])
            .spawn();

        match result {
            Ok(_) => {
                println!("Opened Edge popup: {}", url);
                Ok(())
            }
            Err(e) => {
                eprintln!("Failed to open Edge: {}", e);
                // Fallback: try opening with default browser
                let _ = std::process::Command::new("cmd")
                    .args(["/C", "start", "", &url])
                    .spawn();
                Ok(())
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Open Windows Focus Sessions (ms-clock: protocol)
/// Temporarily disables always-on-top and opens centered on primary monitor
#[tauri::command]
async fn open_focus_sessions(window: tauri::Window) -> Result<(), String> {
    // Wall 2 is never always on top, so it has nothing to restore.
    let restore_on_top = window.label() != WALL2_LABEL;
    // Temporarily disable always-on-top so Focus Sessions appears in front
    if restore_on_top {
        let _ = window.set_always_on_top(false);
    }

    // Open Focus Sessions and move to primary monitor center using PowerShell
    let script = r#"
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class WinAPI {
    [DllImport("user32.dll")]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
}
'@

# Open Focus Sessions
Start-Process "ms-clock://focussessions"

# Wait for window to appear
Start-Sleep -Milliseconds 800

# Get primary monitor dimensions
Add-Type -AssemblyName System.Windows.Forms
$primary = [System.Windows.Forms.Screen]::PrimaryScreen
$workArea = $primary.WorkingArea

# Window size for Clock app (larger to show full sidebar)
$winWidth = 1000
$winHeight = 750

# Calculate center position on primary monitor
$x = $workArea.X + ($workArea.Width - $winWidth) / 2
$y = $workArea.Y + ($workArea.Height - $winHeight) / 2

# Find the Clock window (Windows Clock app)
$hwnd = [WinAPI]::FindWindow("ApplicationFrameWindow", "Clock")
if ($hwnd -ne [IntPtr]::Zero) {
    # Move window: SWP_NOZORDER = 0x0004, SWP_NOSIZE = 0x0001
    [WinAPI]::SetWindowPos($hwnd, [IntPtr]::Zero, [int]$x, [int]$y, $winWidth, $winHeight, 0x0000)
    [WinAPI]::SetForegroundWindow($hwnd)
}
"#;

    let result = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ])
        .spawn();

    match result {
        Ok(_) => {
            println!("Opened Windows Focus Sessions on primary monitor");
        }
        Err(e) => {
            eprintln!("Failed to open Focus Sessions: {}", e);
        }
    }

    // Re-enable always-on-top after a delay
    if restore_on_top {
        let window_clone = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(3));
            let _ = window_clone.set_always_on_top(true);
            println!("Restored always-on-top");
        });
    }

    Ok(())
}

/// C# helper shared by the Do Not Disturb commands. Both entry points throw
/// on a failing NTSTATUS so the PowerShell process exits nonzero and the
/// command can report the failure instead of returning Ok.
const FOCUS_ASSIST_CS: &str = r#"
$ErrorActionPreference = 'Stop'
$code = @'
using System;
using System.Runtime.InteropServices;
public class FocusAssist {
    const ulong WNF_SHEL_QUIETHOURS_ACTIVE_PROFILE_CHANGED = 0x0D83063EA3BF5075;

    [DllImport("ntdll.dll")]
    public static extern int NtUpdateWnfStateData(ref ulong StateName, IntPtr Buffer, uint Length, IntPtr TypeId, IntPtr ExplicitScope, uint MatchingChangeStamp, uint CheckChangeStamp);

    [DllImport("ntdll.dll")]
    public static extern int NtQueryWnfStateData(ref ulong StateName, IntPtr TypeId, IntPtr ExplicitScope, out uint ChangeStamp, IntPtr Buffer, ref uint BufferSize);

    public static void SetMode(int mode) {
        ulong state = WNF_SHEL_QUIETHOURS_ACTIVE_PROFILE_CHANGED;
        IntPtr ptr = Marshal.AllocHGlobal(4);
        try {
            Marshal.Copy(BitConverter.GetBytes(mode), 0, ptr, 4);
            int status = NtUpdateWnfStateData(ref state, ptr, 4, IntPtr.Zero, IntPtr.Zero, 0, 0);
            if (status != 0) throw new Exception("NtUpdateWnfStateData 0x" + status.ToString("X8"));
        } finally {
            Marshal.FreeHGlobal(ptr);
        }
    }

    // Returns the active profile: 0 off, 1 priority only, 2 alarms only.
    // An empty state (never written since boot) reads as 0.
    public static int GetMode() {
        ulong state = WNF_SHEL_QUIETHOURS_ACTIVE_PROFILE_CHANGED;
        uint stamp;
        uint size = 4;
        IntPtr ptr = Marshal.AllocHGlobal(4);
        try {
            Marshal.WriteInt32(ptr, 0);
            int status = NtQueryWnfStateData(ref state, IntPtr.Zero, IntPtr.Zero, out stamp, ptr, ref size);
            if (status != 0) throw new Exception("NtQueryWnfStateData 0x" + status.ToString("X8"));
            return size >= 4 ? Marshal.ReadInt32(ptr) : 0;
        } finally {
            Marshal.FreeHGlobal(ptr);
        }
    }
}
'@
Add-Type -TypeDefinition $code
"#;

/// Run a PowerShell script on a blocking thread. Ok carries stdout; a nonzero
/// exit or a missing PowerShell is an Err with the reason.
async fn run_powershell(script: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .output()
            .map_err(|e| format!("PowerShell not available: {e}"))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Parse the profile number `GetMode` prints. Any nonzero profile counts as
/// Do Not Disturb on; anything unparseable is None.
fn parse_dnd_mode(stdout: &str) -> Option<bool> {
    stdout.trim().parse::<i32>().ok().map(|mode| mode != 0)
}

/// Read whether Do Not Disturb is on, through the same WNF state the enable
/// and disable commands write. None when the state cannot be read.
#[tauri::command]
async fn get_do_not_disturb() -> Option<bool> {
    let script = format!("{FOCUS_ASSIST_CS}\n[FocusAssist]::GetMode()\n");
    match run_powershell(script).await {
        Ok(stdout) => parse_dnd_mode(&stdout),
        Err(e) => {
            eprintln!("DND read error: {e}");
            None
        }
    }
}

/// Enable Do Not Disturb (suppress Windows notifications)
/// Uses PowerShell to set Focus Assist to Alarms Only via WNF state
#[tauri::command]
async fn enable_do_not_disturb() -> Result<(), String> {
    let script = format!("{FOCUS_ASSIST_CS}\n[FocusAssist]::SetMode(2)\n");
    match run_powershell(script).await {
        Ok(_) => {
            println!("Do Not Disturb enabled (Focus Assist: Alarms Only)");
            Ok(())
        }
        Err(e) => {
            eprintln!("DND enable error: {e}");
            Err(e)
        }
    }
}

/// Disable Do Not Disturb (restore Windows notifications)
/// Clears the Focus Assist registry keys, then sets the WNF state to off.
/// Only the WNF write decides success; the registry writes are best effort.
#[tauri::command]
async fn disable_do_not_disturb() -> Result<(), String> {
    let registry = r#"
$notifPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings"
$faPath = "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\FocusAssist"
try {
    if (!(Test-Path $notifPath)) { New-Item -Path $notifPath -Force | Out-Null }
    New-ItemProperty -Path $notifPath -Name "NOC_GLOBAL_SETTING_DND" -Value 0 -PropertyType DWord -Force | Out-Null
    if (!(Test-Path $faPath)) { New-Item -Path $faPath -Force | Out-Null }
    New-ItemProperty -Path $faPath -Name "QuietHoursActive" -Value 0 -PropertyType DWord -Force | Out-Null
    New-ItemProperty -Path $faPath -Name "QuietHoursEnabled" -Value 0 -PropertyType DWord -Force | Out-Null
} catch {}
[FocusAssist]::SetMode(0)
"#;
    let script = format!("{FOCUS_ASSIST_CS}\n{registry}");
    match run_powershell(script).await {
        Ok(_) => {
            println!("Do Not Disturb disabled (registry + WNF)");
            Ok(())
        }
        Err(e) => {
            eprintln!("DND disable error: {e}");
            Err(e)
        }
    }
}

/// Turn off all monitors (computer stays running)
#[cfg(windows)]
#[tauri::command]
async fn turn_off_monitors() -> Result<(), String> {
    use windows::Win32::Foundation::WPARAM;
    use windows::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, HWND_BROADCAST, SC_MONITORPOWER, SMTO_ABORTIFHUNG, SMTO_BLOCK,
        WM_SYSCOMMAND,
    };

    tauri::async_runtime::spawn_blocking(|| {
        unsafe {
            // SC_MONITORPOWER with lParam = 2 turns off the monitor
            // lParam values: -1 = on, 1 = low power, 2 = off
            //
            // SendMessageTimeoutW rather than SendMessageW: a broadcast reaches
            // every top-level window in the session, and the blocking variant
            // hangs this thread for as long as any one of them is unresponsive.
            // SMTO_ABORTIFHUNG plus a 1s cap bounds that.
            let mut result: usize = 0;
            let sent = SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SYSCOMMAND,
                WPARAM(SC_MONITORPOWER as usize),
                windows::Win32::Foundation::LPARAM(2),
                SMTO_ABORTIFHUNG | SMTO_BLOCK,
                1000,
                Some(&mut result as *mut usize),
            );
            println!("Monitor power off sent, result: {:?}", sent);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Open a URL (Teams/Zoom meeting) and position the window on primary monitor
#[cfg(windows)]
#[tauri::command]
async fn open_meeting_on_primary(url: String) -> Result<(), String> {
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, SetForegroundWindow, SetWindowPos, HWND_TOP, SWP_ASYNCWINDOWPOS,
        SWP_NOSIZE, SWP_SHOWWINDOW,
    };

    let url_clone = url.clone();

    tauri::async_runtime::spawn_blocking(move || {
        // Open the URL using the default handler
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url_clone])
            .spawn()
            .map_err(|e| e.to_string())?;

        // Wait for window to appear and stabilize
        std::thread::sleep(std::time::Duration::from_millis(1500));

        unsafe {
            // Get the foreground window (should be the newly opened app)
            let hwnd = GetForegroundWindow();
            if hwnd.0 == std::ptr::null_mut() {
                return Ok(());
            }

            // Get primary monitor (at point 0,0)
            let monitor = MonitorFromPoint(
                windows::Win32::Foundation::POINT { x: 0, y: 0 },
                MONITOR_DEFAULTTOPRIMARY,
            );
            let mut monitor_info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };

            if GetMonitorInfoW(monitor, &mut monitor_info).as_bool() {
                // Center on primary monitor
                let work_width = monitor_info.rcWork.right - monitor_info.rcWork.left;
                let work_height = monitor_info.rcWork.bottom - monitor_info.rcWork.top;
                let x = monitor_info.rcWork.left + (work_width / 2) - 400;
                let y = monitor_info.rcWork.top + (work_height / 2) - 300;

                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOP,
                    x,
                    y,
                    0,
                    0,
                    SWP_NOSIZE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS,
                );

                // Bring to front
                let _ = SetForegroundWindow(hwnd);
            }
        }

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ================================================================
// AUDIO MIXER - Windows Core Audio API
// ================================================================

/// Audio session info for frontend
#[cfg(windows)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioSessionInfo {
    pub id: String,
    pub name: String,
    pub volume: u32,
    pub muted: bool,
}

/// Master volume info
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MasterVolumeInfo {
    pub volume: u32,
    pub muted: bool,
}

/// Full audio levels response
#[cfg(windows)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioLevelsResponse {
    pub master: MasterVolumeInfo,
    pub sessions: Vec<AudioSessionInfo>,
}

/// Get all audio sessions and their volume levels
#[cfg(windows)]
#[tauri::command]
async fn get_audio_sessions() -> Result<AudioLevelsResponse, String> {
    tauri::async_runtime::spawn_blocking(|| {
        unsafe {
            // Initialize COM
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

            // Get device enumerator
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Failed to create device enumerator: {}", e))?;

            // Get default audio endpoint
            let device: IMMDevice = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(|e| format!("Failed to get default audio endpoint: {}", e))?;

            // Get audio session manager
            let session_manager: IAudioSessionManager2 = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Failed to activate session manager: {}", e))?;

            // Get master volume (via endpoint volume)
            let endpoint_volume: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Failed to get endpoint volume: {}", e))?;

            let master_level = endpoint_volume.GetMasterVolumeLevelScalar().unwrap_or(1.0);
            let master_muted = endpoint_volume.GetMute().unwrap_or(BOOL(0)).as_bool();

            let master = MasterVolumeInfo {
                volume: (master_level * 100.0) as u32,
                muted: master_muted,
            };

            // Get session enumerator
            let session_enumerator: IAudioSessionEnumerator = session_manager
                .GetSessionEnumerator()
                .map_err(|e| format!("Failed to get session enumerator: {}", e))?;

            let session_count = session_enumerator.GetCount().unwrap_or(0);
            let mut sessions = Vec::new();

            for i in 0..session_count {
                if let Ok(session_control) = session_enumerator.GetSession(i) {
                    let session_control: IAudioSessionControl = session_control;

                    // Get extended session control for process info
                    if let Ok(session_control2) = session_control.cast::<IAudioSessionControl2>() {
                        // Get process ID
                        let pid = session_control2.GetProcessId().unwrap_or(0);
                        if pid == 0 {
                            continue; // Skip system sounds
                        }

                        // Get process name from PID
                        let process_name =
                            get_process_name(pid).unwrap_or_else(|| format!("PID:{}", pid));

                        // Get volume control
                        if let Ok(volume_control) = session_control.cast::<ISimpleAudioVolume>() {
                            let volume = volume_control.GetMasterVolume().unwrap_or(1.0);
                            let muted = volume_control.GetMute().unwrap_or(BOOL(0)).as_bool();

                            sessions.push(AudioSessionInfo {
                                id: format!("{}:{}", pid, process_name),
                                name: process_name,
                                volume: (volume * 100.0) as u32,
                                muted,
                            });
                        }
                    }
                }
            }

            Ok(AudioLevelsResponse { master, sessions })
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// PID -> process-name cache.
///
/// get_audio_sessions runs every 2s and used to do an OpenProcess +
/// K32GetModuleBaseNameW for every active session on every poll - the bulk of
/// the cost of the most expensive recurring command in the app. A process name
/// never changes for a live PID, so the lookup is memoized.
///
/// Windows does recycle PIDs, so the map is flushed periodically to bound how
/// long a recycled PID could report the previous process's name.
static PROCESS_NAME_CACHE: Mutex<Option<(std::time::Instant, std::collections::HashMap<u32, String>)>> =
    Mutex::new(None);
const PROCESS_NAME_CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(300);

/// Get process name from PID (memoized, see PROCESS_NAME_CACHE)
#[cfg(windows)]
fn get_process_name(pid: u32) -> Option<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::ProcessStatus::K32GetModuleBaseNameW;
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ,
    };

    if pid == 0 {
        return None;
    }

    // Fast path: serve from cache, flushing it first if it has aged out.
    if let Ok(mut guard) = PROCESS_NAME_CACHE.lock() {
        let now = std::time::Instant::now();
        match guard.as_ref() {
            Some((stamped, _)) if now.duration_since(*stamped) >= PROCESS_NAME_CACHE_TTL => {
                *guard = Some((now, std::collections::HashMap::new()));
            }
            None => {
                *guard = Some((now, std::collections::HashMap::new()));
            }
            _ => {}
        }
        if let Some((_, map)) = guard.as_ref() {
            if let Some(name) = map.get(&pid) {
                return Some(name.clone());
            }
        }
    }

    let resolved = unsafe {
        let handle = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid).ok()?;
        let mut name = [0u16; 260];
        let len = K32GetModuleBaseNameW(handle, None, &mut name);
        let _ = CloseHandle(handle);

        if len > 0 {
            Some(String::from_utf16_lossy(&name[..len as usize]))
        } else {
            None
        }
    };

    // Only successful lookups are cached; a failure may be a transient
    // permission issue and should be retried on the next poll.
    if let Some(ref name) = resolved {
        if let Ok(mut guard) = PROCESS_NAME_CACHE.lock() {
            if let Some((_, map)) = guard.as_mut() {
                map.insert(pid, name.clone());
            }
        }
    }

    resolved
}

/// Set volume for a specific audio session
#[cfg(windows)]
#[tauri::command]
async fn set_audio_session_volume(session_name: String, level: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| e.to_string())?;

            let device: IMMDevice = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(|e| e.to_string())?;

            // Handle master volume specially
            if session_name.to_lowercase() == "master" {
                let endpoint_volume: IAudioEndpointVolume = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e: windows::core::Error| e.to_string())?;
                endpoint_volume
                    .SetMasterVolumeLevelScalar(level as f32 / 100.0, std::ptr::null())
                    .map_err(|e| e.to_string())?;
                return Ok(());
            }

            let session_manager: IAudioSessionManager2 = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| e.to_string())?;

            let session_enumerator = session_manager
                .GetSessionEnumerator()
                .map_err(|e| e.to_string())?;

            let session_count = session_enumerator.GetCount().unwrap_or(0);
            let target_name = session_name.to_lowercase();

            for i in 0..session_count {
                if let Ok(session_control) = session_enumerator.GetSession(i) {
                    let session_control: IAudioSessionControl = session_control;
                    if let Ok(session_control2) = session_control.cast::<IAudioSessionControl2>() {
                        let pid = session_control2.GetProcessId().unwrap_or(0);
                        if pid == 0 {
                            continue;
                        }

                        let process_name = get_process_name(pid).unwrap_or_default().to_lowercase();
                        if process_name.contains(&target_name)
                            || target_name.contains(&process_name.replace(".exe", ""))
                        {
                            if let Ok(volume_control) = session_control.cast::<ISimpleAudioVolume>()
                            {
                                volume_control
                                    .SetMasterVolume(level as f32 / 100.0, std::ptr::null())
                                    .map_err(|e| e.to_string())?;
                            }
                        }
                    }
                }
            }

            Ok(())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Toggle mute for a specific audio session
#[cfg(windows)]
#[tauri::command]
async fn toggle_audio_session_mute(session_name: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| e.to_string())?;

            let device: IMMDevice = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(|e| e.to_string())?;

            // Handle master volume specially
            if session_name.to_lowercase() == "master" {
                let endpoint_volume: IAudioEndpointVolume = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e: windows::core::Error| e.to_string())?;
                let current_mute = endpoint_volume.GetMute().unwrap_or(BOOL(0)).as_bool();
                endpoint_volume
                    .SetMute(!current_mute, std::ptr::null())
                    .map_err(|e| e.to_string())?;
                return Ok(!current_mute);
            }

            let session_manager: IAudioSessionManager2 = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| e.to_string())?;

            let session_enumerator = session_manager
                .GetSessionEnumerator()
                .map_err(|e| e.to_string())?;

            let session_count = session_enumerator.GetCount().unwrap_or(0);
            let target_name = session_name.to_lowercase();
            let mut new_mute_state = false;

            for i in 0..session_count {
                if let Ok(session_control) = session_enumerator.GetSession(i) {
                    let session_control: IAudioSessionControl = session_control;
                    if let Ok(session_control2) = session_control.cast::<IAudioSessionControl2>() {
                        let pid = session_control2.GetProcessId().unwrap_or(0);
                        if pid == 0 {
                            continue;
                        }

                        let process_name = get_process_name(pid).unwrap_or_default().to_lowercase();
                        if process_name.contains(&target_name)
                            || target_name.contains(&process_name.replace(".exe", ""))
                        {
                            if let Ok(volume_control) = session_control.cast::<ISimpleAudioVolume>()
                            {
                                let current_mute =
                                    volume_control.GetMute().unwrap_or(BOOL(0)).as_bool();
                                new_mute_state = !current_mute;
                                let _ = volume_control.SetMute(new_mute_state, std::ptr::null());
                            }
                        }
                    }
                }
            }

            Ok(new_mute_state)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Toggle mute for ALL microphones/capture devices
/// Returns true if microphones are now muted, false if unmuted
#[cfg(windows)]
#[tauri::command]
async fn toggle_all_microphones_mute() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Failed to create device enumerator: {}", e))?;

            // Get ALL active capture (input) devices
            let device_collection: IMMDeviceCollection = enumerator
                .EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)
                .map_err(|e| format!("Failed to enumerate capture devices: {}", e))?;

            let device_count = device_collection.GetCount().unwrap_or(0);

            if device_count == 0 {
                return Err("No active microphones found".to_string());
            }

            println!("[MicMute] Found {} active capture device(s)", device_count);

            // First, check if ANY mic is unmuted to determine toggle direction
            let mut any_unmuted = false;
            for i in 0..device_count {
                if let Ok(device) = device_collection.Item(i) {
                    if let Ok(endpoint_volume) =
                        device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
                    {
                        let is_muted = endpoint_volume.GetMute().unwrap_or(BOOL(0)).as_bool();
                        if !is_muted {
                            any_unmuted = true;
                            break;
                        }
                    }
                }
            }

            // If any mic is unmuted, mute all. If all are muted, unmute all.
            let new_mute_state = any_unmuted;

            for i in 0..device_count {
                if let Ok(device) = device_collection.Item(i) {
                    if let Ok(endpoint_volume) =
                        device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
                    {
                        match endpoint_volume.SetMute(new_mute_state, std::ptr::null()) {
                            Ok(_) => println!(
                                "[MicMute] Device {}: {}",
                                i,
                                if new_mute_state { "MUTED" } else { "UNMUTED" }
                            ),
                            Err(e) => {
                                eprintln!("[MicMute] Failed to set mute on device {}: {}", i, e)
                            }
                        }
                    }
                }
            }

            Ok(new_mute_state)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// ================================================================
// CLAUDE STATS - Local Analytics Reading
// ================================================================

/// Claude usage statistics
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClaudeStats {
    pub lifetime_cost: f64,
    pub today_cost: f64,
    pub today_input_tokens: i64,
    pub today_output_tokens: i64,
    pub today_cache_read_tokens: i64,
    pub today_cache_write_tokens: i64,
    pub today_messages: i64,
    pub daily_costs: Vec<f64>,
    pub models: std::collections::HashMap<String, f64>,
}

/// Get Claude usage stats from local files
#[tauri::command]
async fn get_claude_stats() -> Result<ClaudeStats, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let home_dir = dirs::home_dir().ok_or("Could not find home directory")?;
        let claude_dir = home_dir.join(".claude");

        let mut stats = ClaudeStats {
            lifetime_cost: 0.0,
            today_cost: 0.0,
            today_input_tokens: 0,
            today_output_tokens: 0,
            today_cache_read_tokens: 0,
            today_cache_write_tokens: 0,
            today_messages: 0,
            daily_costs: Vec::new(),
            models: std::collections::HashMap::new(),
        };

        // Try to read live-today-stats.json first (most up-to-date)
        let live_stats_path = claude_dir.join("live-today-stats.json");
        if live_stats_path.exists() {
            if let Ok(content) = fs::read_to_string(&live_stats_path) {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&content) {
                    stats.today_cost = json["cost"].as_f64().unwrap_or(0.0);
                    stats.today_input_tokens = json["inputTokens"].as_i64().unwrap_or(0);
                    stats.today_output_tokens = json["outputTokens"].as_i64().unwrap_or(0);
                    stats.today_cache_read_tokens = json["cacheReadTokens"].as_i64().unwrap_or(0);
                    stats.today_cache_write_tokens = json["cacheWriteTokens"].as_i64().unwrap_or(0);
                    stats.today_messages = json["messages"].as_i64().unwrap_or(0);

                    // Extract model breakdown
                    if let Some(models) = json["models"].as_object() {
                        for (model_id, model_data) in models {
                            let cost = model_data["cost"].as_f64().unwrap_or(0.0);
                            let display_name = if model_id.contains("opus") {
                                "Opus"
                            } else if model_id.contains("sonnet") {
                                "Sonnet"
                            } else if model_id.contains("haiku") {
                                "Haiku"
                            } else {
                                model_id.as_str()
                            };
                            *stats.models.entry(display_name.to_string()).or_insert(0.0) += cost;
                        }
                    }
                }
            }
        }

        // Try to read from analytics.db for historical data
        let db_path = claude_dir.join("analytics.db");
        if db_path.exists() {
            if let Ok(conn) = rusqlite::Connection::open(&db_path) {
                // Get lifetime cost
                if let Ok(total) = conn.query_row(
                    "SELECT COALESCE(SUM(cost), 0) FROM daily_snapshots",
                    [],
                    |row| row.get::<_, f64>(0),
                ) {
                    stats.lifetime_cost = total;
                }

                // Get daily costs for sparkline (last 14 days)
                if let Ok(mut stmt) = conn.prepare(
                    "SELECT cost FROM daily_snapshots ORDER BY date DESC LIMIT 14",
                ) {
                    if let Ok(rows) = stmt.query_map([], |row| row.get::<_, f64>(0)) {
                        let mut costs: Vec<f64> = rows.filter_map(|r| r.ok()).collect();
                        costs.reverse(); // Oldest first for sparkline
                        stats.daily_costs = costs;
                    }
                }

                // If we didn't get today's cost from live stats, try db
                if stats.today_cost == 0.0 {
                    let today = chrono_lite_today();
                    if let Ok(cost) = conn.query_row(
                        "SELECT cost FROM daily_snapshots WHERE date = ?1",
                        [&today],
                        |row| row.get::<_, f64>(0),
                    ) {
                        stats.today_cost = cost;
                    }
                }

                // Get model usage totals if not from live stats
                if stats.models.is_empty() {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT model, SUM(input_tokens + output_tokens) as total_tokens FROM model_usage GROUP BY model",
                    ) {
                        if let Ok(rows) = stmt.query_map([], |row| {
                            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
                        }) {
                            for row in rows.filter_map(|r| r.ok()) {
                                let display_name = if row.0.contains("opus") {
                                    "Opus"
                                } else if row.0.contains("sonnet") {
                                    "Sonnet"
                                } else if row.0.contains("haiku") {
                                    "Haiku"
                                } else {
                                    &row.0
                                };
                                *stats.models.entry(display_name.to_string()).or_insert(0.0) += row.1 as f64;
                            }
                        }
                    }
                }
            }
        }

        // Add today's cost to lifetime if not already included
        if stats.lifetime_cost > 0.0 && !stats.daily_costs.is_empty() {
            // Lifetime is from db, add today's live cost
            stats.lifetime_cost += stats.today_cost;
        }

        Ok(stats)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Get today's date in YYYY-MM-DD format
fn chrono_lite_today() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    chrono_lite_format(now)
        .split('T')
        .next()
        .unwrap_or("")
        .to_string()
}

// ================================================================
// SYSTEM STATS
//
// The stats widget draws four percentages: CPU, GPU, RAM and per-drive used
// space. It used to get them by polling LibreHardwareMonitor's HTTP server on
// localhost:8085 every 2s and walking its sensor tree. That meant a second
// application had to be running, and LHM's ring-0 driver polls SMBus / EC /
// SuperIO sensors (temperatures, fans, voltages, clocks) that this widget never
// reads - a well-documented source of system-wide DPC latency spikes and mouse
// micro-stutter.
//
// None of the four numbers need kernel access:
//   CPU / RAM / disk -> sysinfo (NtQuerySystemInformation, GlobalMemoryStatusEx,
//                       GetDiskFreeSpaceEx), all user mode.
//   GPU              -> NVML, NVIDIA's user-mode management library that ships
//                       with the driver, falling back to the PDH "GPU Engine"
//                       performance counter, which is the same vendor-agnostic
//                       source Task Manager uses.
//
// The SystemStatsSummary / DriveUsage shape is unchanged so the frontend needs
// no changes.
// ================================================================

#[derive(Debug, Clone, Serialize, Default)]
pub struct SystemStatsSummary {
    pub cpu: f32,
    pub gpu: f32,
    pub ram: f32,
    pub drives: Vec<DriveUsage>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DriveUsage {
    pub name: String,
    pub used_percent: f32,
}

/// Long-lived `System` handle.
///
/// CPU usage is a delta between two refreshes, so the handle has to persist
/// across polls. Refreshes are targeted (`refresh_cpu_usage`, `refresh_memory`)
/// rather than `refresh_all`, which would re-enumerate every process on the
/// machine every 2 seconds.
static SYSINFO: std::sync::OnceLock<Mutex<sysinfo::System>> = std::sync::OnceLock::new();

fn sysinfo_handle() -> &'static Mutex<sysinfo::System> {
    SYSINFO.get_or_init(|| Mutex::new(sysinfo::System::new()))
}

/// Disks are enumerated separately and refreshed on a slower cadence than the
/// 2s stats poll - used space does not move meaningfully in two seconds, and
/// re-enumerating volumes hits the filesystem.
static DISKS: std::sync::OnceLock<Mutex<(sysinfo::Disks, std::time::Instant)>> =
    std::sync::OnceLock::new();
const DISK_REFRESH_SECS: u64 = 60;

/// NVML handle. `Err` means no NVIDIA driver on this machine, in which case we
/// use the PDH counter instead. Initialised once; NVML init is not cheap.
static NVML: std::sync::OnceLock<Result<nvml_wrapper::Nvml, String>> = std::sync::OnceLock::new();

pub(crate) fn nvml_handle() -> Option<&'static nvml_wrapper::Nvml> {
    NVML.get_or_init(|| {
        nvml_wrapper::Nvml::init().map_err(|e| {
            println!("NVML unavailable ({}); falling back to PDH GPU counter", e);
            e.to_string()
        })
    })
    .as_ref()
    .ok()
}

/// GPU utilisation 0-100, or None if neither source is available.
#[cfg(windows)]
fn read_gpu_percent() -> Option<f32> {
    if let Some(nvml) = nvml_handle() {
        if let Ok(device) = nvml.device_by_index(0) {
            if let Ok(util) = device.utilization_rates() {
                return Some(util.gpu as f32);
            }
        }
    }
    pdh_gpu_percent()
}

/// Vendor-agnostic GPU utilisation via PDH.
///
/// `\GPU Engine(*)\Utilization Percentage` is what Task Manager graphs. The
/// query handle is kept open across polls: PDH rate counters need two samples
/// to produce a value, and at a 2s poll interval the previous sample is always
/// there after the first call.
struct PdhQuery(isize);
// The handle is owned by this process and only touched under the mutex below.
unsafe impl Send for PdhQuery {}

static PDH_GPU: std::sync::OnceLock<Option<Mutex<PdhQuery>>> = std::sync::OnceLock::new();

#[cfg(windows)]
fn pdh_gpu_percent() -> Option<f32> {
    use windows::core::w;
    use windows::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
        PDH_FMT, PDH_FMT_COUNTERVALUE_ITEM_W,
    };

    // PDH_FMT_DOUBLE (0x200) | PDH_FMT_NOCAP100 (0x8000). The windows crate
    // exports the former but not the latter. NOCAP100 stops PDH clamping each
    // engine instance at 100, which matters because we sum instances.
    const FMT: PDH_FMT = PDH_FMT(0x200 | 0x8000);

    let query = PDH_GPU
        .get_or_init(|| unsafe {
            let mut handle: isize = 0;
            if PdhOpenQueryW(None, 0, &mut handle) != 0 {
                return None;
            }
            let mut counter: isize = 0;
            // engtype_3D only: summing every engine (copy, video decode, ...)
            // double-counts work and can exceed 100%.
            if PdhAddEnglishCounterW(
                handle,
                w!("\\GPU Engine(*engtype_3D)\\Utilization Percentage"),
                0,
                &mut counter,
            ) != 0
            {
                return None;
            }
            // Prime the counter so the next collection has a baseline.
            let _ = PdhCollectQueryData(handle);
            Some(Mutex::new(PdhQuery(handle)))
        })
        .as_ref()?;

    let guard = query.lock().ok()?;
    unsafe {
        if PdhCollectQueryData(guard.0) != 0 {
            return None;
        }

        // Size the buffer, then fill it.
        let mut buf_size: u32 = 0;
        let mut item_count: u32 = 0;
        PdhGetFormattedCounterArrayW(
            guard.0,
            FMT,
            &mut buf_size,
            &mut item_count,
            None,
        );
        if buf_size == 0 || item_count == 0 {
            return Some(0.0);
        }

        let mut buffer = vec![0u8; buf_size as usize];
        if PdhGetFormattedCounterArrayW(
            guard.0,
            FMT,
            &mut buf_size,
            &mut item_count,
            Some(buffer.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W),
        ) != 0
        {
            return None;
        }

        let items = std::slice::from_raw_parts(
            buffer.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W,
            item_count as usize,
        );
        let total: f64 = items.iter().map(|i| i.FmtValue.Anonymous.doubleValue).sum();
        Some((total as f32).clamp(0.0, 100.0))
    }
}

/// Blocking read behind `get_system_stats`; the Wall 2 machines feed calls it too.
#[cfg(windows)]
pub(crate) fn read_system_stats() -> Result<SystemStatsSummary, String> {
    use sysinfo::Disks;

    let mut out = SystemStatsSummary::default();

    {
        let mut sys = sysinfo_handle()
            .lock()
            .map_err(|_| "system info lock poisoned".to_string())?;
        sys.refresh_cpu_usage();
        sys.refresh_memory();

        out.cpu = sys.global_cpu_usage();

        let total = sys.total_memory();
        if total > 0 {
            out.ram = (sys.used_memory() as f64 / total as f64 * 100.0) as f32;
        }
    }

    out.gpu = read_gpu_percent().unwrap_or(0.0);

    {
        let disks_cell = DISKS.get_or_init(|| {
            Mutex::new((
                Disks::new_with_refreshed_list(),
                std::time::Instant::now(),
            ))
        });
        let mut guard = disks_cell
            .lock()
            .map_err(|_| "disk info lock poisoned".to_string())?;
        if guard.1.elapsed().as_secs() >= DISK_REFRESH_SECS {
            guard.0.refresh_list();
            guard.1 = std::time::Instant::now();
        }

        for disk in guard.0.list() {
            let total = disk.total_space();
            if total == 0 {
                continue;
            }
            let used = total.saturating_sub(disk.available_space());
            // Mount point without the trailing separator: "C:" rather than
            // "C:\", matching the drive names the widget used to show.
            let name = disk
                .mount_point()
                .to_string_lossy()
                .trim_end_matches(['\\', '/'])
                .to_string();
            if name.is_empty() {
                continue;
            }
            let used_percent = (used as f64 / total as f64 * 100.0) as f32;
            if let Some(existing) = out.drives.iter_mut().find(|d| d.name == name) {
                existing.used_percent = used_percent;
            } else {
                out.drives.push(DriveUsage {
                    name,
                    used_percent,
                });
            }
        }
        out.drives.sort_by(|a, b| a.name.cmp(&b.name));
    }

    Ok(out)
}

/// Not Windows: no system stats source.
#[cfg(not(windows))]
pub(crate) fn read_system_stats() -> Result<SystemStatsSummary, String> {
    Err("System stats are only available on Windows".to_string())
}

#[cfg(windows)]
#[tauri::command]
async fn get_system_stats() -> Result<SystemStatsSummary, String> {
    tauri::async_runtime::spawn_blocking(read_system_stats)
        .await
        .map_err(|e| e.to_string())?
}

// ================================================================
// MICROSOFT OAUTH TOKEN EXCHANGE
// The webview cannot call the Azure token endpoint itself: WebView2 sends
// an Origin header, which Azure interprets as a SPA call and rejects for
// desktop-registered redirect URIs. These commands proxy the two
// token-endpoint calls; the raw response body is returned for the frontend
// to parse - including Azure's error JSON on 4xx, which the frontend
// classifies as permanent vs transient. Only genuine transport failures
// surface as Err (the frontend's "network error, retry later" path).
// ================================================================

const MS_TOKEN_ENDPOINT: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/token";

fn post_token_request(form: &[(&str, &str)]) -> Result<String, String> {
    let result = ureq::post(MS_TOKEN_ENDPOINT)
        .timeout(std::time::Duration::from_secs(15))
        .send_form(form);

    match result {
        Ok(response) => response
            .into_string()
            .map_err(|e| format!("Failed to read token response: {}", e)),
        Err(ureq::Error::Status(_code, response)) => response
            .into_string()
            .map_err(|e| format!("Failed to read token error response: {}", e)),
        Err(e) => Err(format!("Token request failed: {}", e)),
    }
}

#[tauri::command]
async fn exchange_oauth_code(
    client_id: String,
    code: String,
    code_verifier: String,
    redirect_uri: String,
    scope: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        post_token_request(&[
            ("client_id", client_id.as_str()),
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("code_verifier", code_verifier.as_str()),
            ("scope", scope.as_str()),
        ])
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn refresh_oauth_token(
    client_id: String,
    refresh_token: String,
    scope: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        post_token_request(&[
            ("client_id", client_id.as_str()),
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.as_str()),
            ("scope", scope.as_str()),
        ])
    })
    .await
    .map_err(|e| e.to_string())?
}

// ================================================================
// OAUTH CALLBACK SERVER
// Temporary HTTP server to catch OAuth redirects in production builds
// ================================================================

use std::sync::atomic::AtomicBool as OAuthAtomicBool;

/// Global flag to control OAuth server shutdown
static OAUTH_SERVER_RUNNING: OAuthAtomicBool = OAuthAtomicBool::new(false);

/// HTML content for the OAuth callback page
const OAUTH_CALLBACK_HTML: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Widget Wall - Authentication</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
      color: #fff;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .container {
      background: rgba(255, 255, 255, 0.1);
      backdrop-filter: blur(10px);
      border-radius: 16px;
      padding: 40px;
      max-width: 500px;
      text-align: center;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
    }
    .icon { width: 64px; height: 64px; margin-bottom: 20px; }
    .icon.success { color: #4ade80; }
    .icon.error { color: #f87171; }
    h1 { font-size: 24px; margin-bottom: 16px; }
    p { color: rgba(255, 255, 255, 0.8); line-height: 1.6; margin-bottom: 20px; }
    .code-box {
      background: rgba(0, 0, 0, 0.3);
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 8px;
      padding: 16px;
      margin: 20px 0;
      font-family: monospace;
      font-size: 12px;
      word-break: break-all;
      color: #fbbf24;
      max-height: 100px;
      overflow-y: auto;
    }
    .btn {
      background: #3b82f6;
      color: white;
      border: none;
      padding: 12px 24px;
      border-radius: 8px;
      font-size: 16px;
      cursor: pointer;
      transition: background 0.2s;
    }
    .btn:hover { background: #2563eb; }
    .btn.copied { background: #22c55e; }
    .instructions {
      background: rgba(59, 130, 246, 0.2);
      border-radius: 8px;
      padding: 16px;
      margin-top: 20px;
      text-align: left;
    }
    .instructions ol { margin-left: 20px; }
    .instructions li { margin: 8px 0; color: rgba(255, 255, 255, 0.9); }
  </style>
</head>
<body>
  <div class="container" id="container">
    <div id="loading">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="10"/>
        <path d="M12 6v6l4 2"/>
      </svg>
      <h1>Processing...</h1>
      <p>Please wait while we complete authentication.</p>
    </div>
  </div>
  <script>
    (function() {
      const container = document.getElementById('container');
      const hash = window.location.hash.substring(1);
      const hashParams = new URLSearchParams(hash);
      const accessToken = hashParams.get('access_token');
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      const error = params.get('error') || hashParams.get('error');
      const errorDescription = params.get('error_description') || hashParams.get('error_description');

      if (accessToken) {
        localStorage.setItem('twitch-access-token', accessToken);
        localStorage.setItem('twitch-logged-in', 'true');
        container.innerHTML = `
          <svg class="icon success" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/><path d="M8 12l2 2 4-4"/>
          </svg>
          <h1>Twitch Connected!</h1>
          <p>Your Twitch account has been linked. This window will close automatically.</p>
        `;
        setTimeout(() => window.close(), 1500);
        return;
      }

      if (error) {
        container.innerHTML = `
          <svg class="icon error" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/>
            <line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
          </svg>
          <h1>Authentication Failed</h1>
          <p>${errorDescription || error}</p>
          <p style="margin-top: 20px;">Please close this window and try again in Widget Wall Desktop.</p>
        `;
        return;
      }

      if (code) {
        container.innerHTML = `
          <svg class="icon success" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/><path d="M8 12l2 2 4-4"/>
          </svg>
          <h1>Authentication Successful!</h1>
          <p>Your Microsoft account has been authenticated. Copy the code below and paste it in Widget Wall Desktop.</p>
          <div class="code-box" id="code-box">${code}</div>
          <button class="btn" id="copy-btn" onclick="copyCode()">Copy Code to Clipboard</button>
          <div class="instructions">
            <strong>Next steps:</strong>
            <ol>
              <li>Click "Copy Code to Clipboard" above</li>
              <li>Return to Widget Wall Desktop</li>
              <li>Open Settings and click "Paste Auth Code"</li>
              <li>Close this browser tab</li>
            </ol>
          </div>
        `;
        setTimeout(() => copyCode(), 500);
      } else {
        container.innerHTML = `
          <svg class="icon error" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="12"/><circle cx="12" cy="16" r="1" fill="currentColor"/>
          </svg>
          <h1>Unexpected Response</h1>
          <p>No authentication code was received. Please close this window and try signing in again.</p>
        `;
      }
    })();

    function copyCode() {
      const codeBox = document.getElementById('code-box');
      const copyBtn = document.getElementById('copy-btn');
      if (codeBox && copyBtn) {
        navigator.clipboard.writeText(codeBox.textContent).then(() => {
          copyBtn.textContent = 'Copied!';
          copyBtn.classList.add('copied');
          setTimeout(() => {
            copyBtn.textContent = 'Copy Code to Clipboard';
            copyBtn.classList.remove('copied');
          }, 2000);
        }).catch(() => {
          const range = document.createRange();
          range.selectNode(codeBox);
          window.getSelection().removeAllRanges();
          window.getSelection().addRange(range);
          copyBtn.textContent = 'Select All (Ctrl+C to copy)';
        });
      }
    }
  </script>
</body>
</html>"##;

/// Start the OAuth callback server on port 8420
/// This is used to catch OAuth redirects when running the production build
/// Uses HTTP on port 8420 to avoid conflicts with Tauri dev server
#[tauri::command]
async fn start_oauth_server() -> Result<String, String> {
    use std::time::Duration;

    // Check if already running
    if OAUTH_SERVER_RUNNING.load(Ordering::SeqCst) {
        return Ok("OAuth server already running".to_string());
    }

    // Start the server in a background thread
    thread::spawn(move || {
        // Use HTTP for localhost OAuth (allowed by RFC 8252 for native apps)
        // Port 8420 to avoid conflicts with dev server on 1420
        let server = match tiny_http::Server::http("127.0.0.1:8420") {
            Ok(s) => s,
            Err(e) => {
                println!("[OAuth Server] Failed to start: {}", e);
                return;
            }
        };

        OAUTH_SERVER_RUNNING.store(true, Ordering::SeqCst);
        println!("[OAuth Server] Started on port 8420");

        // Server loop with timeout
        let timeout = Duration::from_secs(300); // 5 minute timeout
        let start = std::time::Instant::now();

        while OAUTH_SERVER_RUNNING.load(Ordering::SeqCst) && start.elapsed() < timeout {
            // Non-blocking receive with short timeout
            match server.recv_timeout(Duration::from_millis(500)) {
                Ok(Some(request)) => {
                    let url = request.url().to_string();
                    println!("[OAuth Server] Request: {}", url);

                    // Serve the callback HTML for auth-callback requests
                    if url.starts_with("/auth-callback")
                        || url.contains("code=")
                        || url.contains("access_token=")
                    {
                        let response = tiny_http::Response::from_string(OAUTH_CALLBACK_HTML)
                            .with_header(
                                tiny_http::Header::from_bytes(
                                    &b"Content-Type"[..],
                                    &b"text/html; charset=utf-8"[..],
                                )
                                .unwrap(),
                            );
                        let _ = request.respond(response);

                        // Stop server after serving callback (success case)
                        println!("[OAuth Server] Served callback, shutting down...");
                        OAUTH_SERVER_RUNNING.store(false, Ordering::SeqCst);
                        break;
                    } else {
                        // 404 for other requests
                        let response =
                            tiny_http::Response::from_string("Not Found").with_status_code(404);
                        let _ = request.respond(response);
                    }
                }
                Ok(None) => {
                    // Timeout, continue waiting
                }
                Err(e) => {
                    println!("[OAuth Server] Error: {}", e);
                    break;
                }
            }
        }

        OAUTH_SERVER_RUNNING.store(false, Ordering::SeqCst);
        println!("[OAuth Server] Stopped");
    });

    // Wait a moment for the server to start
    thread::sleep(std::time::Duration::from_millis(100));

    if OAUTH_SERVER_RUNNING.load(Ordering::SeqCst) {
        Ok("OAuth server started on port 8420".to_string())
    } else {
        Err("Failed to start OAuth server".to_string())
    }
}

/// Stop the OAuth callback server
#[tauri::command]
async fn stop_oauth_server() -> Result<String, String> {
    OAUTH_SERVER_RUNNING.store(false, Ordering::SeqCst);
    Ok("OAuth server stopped".to_string())
}

/// Check if OAuth server is running
#[tauri::command]
async fn is_oauth_server_running() -> bool {
    OAUTH_SERVER_RUNNING.load(Ordering::SeqCst)
}

// ================================================================
// PERSISTENT CONFIG STORAGE
// Saves widget config to app data directory (survives reinstalls)
// ================================================================

/// Get the config directory path, creating it if needed
fn get_config_dir() -> Result<PathBuf, String> {
    let app_data = std::env::var("APPDATA").map_err(|_| "Failed to get APPDATA directory")?;
    let config_dir = PathBuf::from(app_data).join("Widget Wall").join("config");

    if !config_dir.exists() {
        fs::create_dir_all(&config_dir)
            .map_err(|e| format!("Failed to create config directory: {}", e))?;
    }

    Ok(config_dir)
}

/// A widget config key names one file in the old app's config folder: 1 to 64 ASCII
/// letters, digits, `_` or `-`. Anything else (`..`, a slash or backslash, a drive, a dot,
/// a NUL, empty, too long) is refused before any path is built, so a key can never point
/// at another file (such as Wall 2's `feeds.json`, which holds the desk token).
fn widget_config_key_ok(key: &str) -> bool {
    !key.is_empty() && key.len() <= 64 && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') && !reserved_device_name(key)
}

/// Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to `LPT9`, any
/// case): as a file name they open the device, not a file in the config folder.
fn reserved_device_name(key: &str) -> bool {
    let k = key.to_ascii_uppercase();
    let b = k.as_bytes();
    matches!(k.as_str(), "CON" | "PRN" | "AUX" | "NUL") || (b.len() == 4 && (k.starts_with("COM") || k.starts_with("LPT")) && (b'1'..=b'9').contains(&b[3]))
}

/// Only the old app's window calls the widget config commands (`src/public/scripts`);
/// nothing in Wall 2's front end does, so its window (and any other) is refused.
fn widget_config_caller_ok(label: &str) -> bool {
    label == MAIN_LABEL
}

/// The old app's commands that take a key or a path from the page run only for its `main`
/// window: the widget config commands, and `open_file`, `copy_file_to_clipboard` and
/// `open_folder_in_explorer` (only `src/public/scripts/widgets/recent-files.js` calls them).
fn old_window_only(label: &str) -> Result<(), String> {
    if widget_config_caller_ok(label) {
        Ok(())
    } else {
        Err("forbidden".to_string())
    }
}

/// The checks both widget config commands make first, in this order: the window, then the key.
fn widget_config_gate(label: &str, key: &str) -> Result<(), String> {
    old_window_only(label)?;
    if !widget_config_key_ok(key) {
        return Err("invalid key".to_string());
    }
    Ok(())
}

/// Save widget configuration to persistent storage
#[tauri::command]
async fn save_widget_config(window: tauri::WebviewWindow, key: String, value: String) -> Result<(), String> {
    widget_config_gate(window.label(), &key)?;
    let config_dir = get_config_dir()?;
    let file_path = config_dir.join(format!("{}.json", key));

    fs::write(&file_path, value).map_err(|e| format!("Failed to save config '{}': {}", key, e))?;

    Ok(())
}

/// Load widget configuration from persistent storage
#[tauri::command]
async fn load_widget_config(window: tauri::WebviewWindow, key: String) -> Result<Option<String>, String> {
    widget_config_gate(window.label(), &key)?;
    let config_dir = get_config_dir()?;
    let file_path = config_dir.join(format!("{}.json", key));

    if !file_path.exists() {
        return Ok(None);
    }

    let content = fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to load config '{}': {}", key, e))?;

    Ok(Some(content))
}

#[cfg(windows)]
fn disable_webview_tracking_prevention(webview: tauri::webview::PlatformWebview) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Profile3, ICoreWebView2_13,
        COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE,
    };
    use windows_core::Interface as WebView2Interface;

    let result = (|| -> windows_core::Result<()> {
        unsafe {
            let core = webview.controller().CoreWebView2()?;
            let profile = core
                .cast::<ICoreWebView2_13>()?
                .Profile()?
                .cast::<ICoreWebView2Profile3>()?;
            profile.SetPreferredTrackingPreventionLevel(
                COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE,
            )?;
        }
        Ok(())
    })();

    if let Err(error) = result {
        eprintln!("WebView2: failed to disable tracking prevention: {error}");
    }
}

#[cfg(windows)]
fn set_webview_visibility(window: &tauri::WebviewWindow, visible: bool) {
    // Also gates the audio push: a hidden WebView throws the levels away.
    WEBVIEW_SHOWN.store(visible, Ordering::SeqCst);
    if let Err(error) = window.with_webview(move |webview| unsafe {
        if let Err(error) = webview.controller().SetIsVisible(visible) {
            eprintln!("WebView2: failed to update visibility: {error}");
        }
    }) {
        eprintln!("WebView2: failed to access visibility controller: {error}");
    }
}

/// Show the WebView only when the user has not hidden the window and Windows
/// is neither locked nor showing dark displays.
#[cfg(windows)]
fn apply_webview_visibility_locked(window: &tauri::WebviewWindow) {
    let visible = !USER_HIDDEN.load(Ordering::SeqCst) && !display_watch::os_hidden();
    set_webview_visibility(window, visible);
}

/// Serializes read-state, apply and emit so two quick transitions (lock, then
/// display-off) cannot be applied out of order. Not on the audio path.
#[cfg(windows)]
static DISPLAY_STATE_LOCK: Mutex<()> = Mutex::new(());

#[cfg(windows)]
fn apply_webview_visibility(window: &tauri::WebviewWindow) {
    let _guard = DISPLAY_STATE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    apply_webview_visibility_locked(window);
}

#[cfg(windows)]
static DISPLAYS_GEN: AtomicU64 = AtomicU64::new(0);
#[cfg(windows)]
static DISPLAYS_TX: std::sync::OnceLock<std::sync::mpsc::Sender<()>> = std::sync::OnceLock::new();

/// Monitor added or removed (WM_DISPLAYCHANGE). Runs on the window procedure,
/// so it only bumps a counter and signals the worker; nothing here can block
/// or panic. Wall 2 only; the old app never registers it.
#[cfg(windows)]
fn on_displays_changed() {
    DISPLAYS_GEN.fetch_add(1, Ordering::SeqCst);
    if let Some(tx) = DISPLAYS_TX.get() {
        let _ = tx.send(());
    }
}

/// The one long-lived worker behind `on_displays_changed`: waits for one
/// second of quiet after a signal, then moves Wall 2 onto the strip. If the
/// strip is not listed yet it retries up to three times, 2 seconds apart,
/// and gives up until the next display change.
#[cfg(windows)]
fn start_displays_worker() {
    use std::sync::mpsc::{channel, RecvTimeoutError};
    use std::time::Duration;
    let (tx, rx) = channel::<()>();
    let spawned = std::thread::Builder::new()
        .name("wall2-displays".into())
        .spawn(move || {
            while rx.recv().is_ok() {
                // Debounce: restart the wait on every further signal.
                loop {
                    match rx.recv_timeout(Duration::from_millis(1000)) {
                        Ok(()) => continue,
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
                let seen = DISPLAYS_GEN.load(Ordering::SeqCst);
                for attempt in 0..4 {
                    if attempt > 0 {
                        std::thread::sleep(Duration::from_millis(2000));
                        // A newer change is queued and will restart the cycle.
                        if DISPLAYS_GEN.load(Ordering::SeqCst) != seen {
                            break;
                        }
                    }
                    let found = APP_HANDLE
                        .get()
                        .map(|app| wall2_window::follow_strip(app, WALL2_LABEL))
                        .unwrap_or(true);
                    if found {
                        break;
                    }
                }
            }
        });
    match spawned {
        Ok(_) => {
            let _ = DISPLAYS_TX.set(tx);
        }
        Err(error) => eprintln!("[Wall2] display worker not started: {error}"),
    }
}

/// Lock / unlock / display power change, from the display watcher. Runs on the
/// window procedure, so the work is moved off it.
#[cfg(windows)]
fn on_display_state_change() {
    let Some(app) = APP_HANDLE.get().cloned() else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        // Read the state now rather than at notification time, so a quick
        // lock-unlock pair always settles on the latest state.
        // The lock is held across read, apply and emit so the last task to run
        // also emits last.
        let _guard = DISPLAY_STATE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let reason = display_watch::os_hidden_reason();
        if let Some(window) = app_window(&app) {
            apply_webview_visibility_locked(&window);
        }
        println!("[Display] os_hidden={:?}", reason);
        wall2_power::lock_changed(display_watch::session_locked());
        wall2_power::display_changed(display_watch::display_is_off());
        let _ = app.emit(
            "display-state",
            DisplayState {
                visible: reason.is_none(),
                reason,
            },
        );
    });
}

#[cfg(windows)]
pub fn run() {
    // Create shared audio buffer
    let audio_buffer = Arc::new(SharedAudioBuffer::default());

    // WebView2 flags that affect embedded media startup.
    #[allow(deprecated)]
    {
        // --disable-direct-composition-video-overlays: route video through the
        // normal GPU compositor instead of DirectComposition MultiPlane Overlays.
        // Chromium's MPO/DComp video-overlay path is a documented source of video
        // stutter/blur on Windows dedicated GPUs (esp. new cards/drivers - e.g. an
        // RTX 5070), and it interacts badly with backdrop-filter + WebGL on the
        // page. Disabling it lets the glass blur + visualizer coexist with smooth
        // video. Costs a little power (MPO is a power optimization); trivial here.
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "--disable-features=msTrackingPrevention,msTrackingProtection \
             --autoplay-policy=no-user-gesture-required \
             --disable-direct-composition-video-overlays");
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        // A reload or navigation of the Wall 2 page cancels every post still in its hold.
        .on_page_load(|webview, payload| {
            if webview.label() == WALL2_LABEL && matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                wall2_youtube::post::page_loaded(webview.app_handle());
            }
        })
        // Plays a ShareX recording in the Captures preview; see wall2_captures_media.rs.
        .register_asynchronous_uri_scheme_protocol("wallcap", |ctx, request, responder| {
            wall2_captures_media::handle(ctx.webview_label().to_string(), request, responder)
        })
        .manage(audio_buffer)
        .invoke_handler(tauri::generate_handler![
            wall2_window::wall2_build_info,
            wall2_feeds::wall2_tasks_next,
            wall2_feeds::wall2_tasks_board,
            wall2_feeds::wall2_tasks_lists,
            wall2_weather::wall2_weather,
            wall2_feeds::wall2_task_done,
            wall2_feeds::wall2_task_add,
            wall2_feeds::wall2_task_list,
            wall2_feeds::wall2_task_move,
            wall2_feeds::wall2_task_due,
            wall2_feeds::wall2_task_estimate,
            wall2_checklist::wall2_task_checklist,
            wall2_checklist::wall2_task_check_line,
            wall2_feeds::wall2_task_title,
            wall2_feeds::wall2_task_time,
            wall2_feeds::wall2_task_snooze,
            wall2_feeds::wall2_task_kind,
            wall2_feeds::wall2_task_delete,
            wall2_feeds::wall2_task_tags,
            wall2_feeds::wall2_subtask_done,
            wall2_feeds::wall2_task_tag_list,
            wall2_feeds::wall2_tasks_summary,
            wall2_feeds::wall2_home_security,
            wall2_feeds::wall2_links,
            wall2_feeds::wall2_open_link,
            wall2_feeds::wall2_open_camera,
            wall2_feeds::wall2_open_task,
            wall2_watch::wall2_watch_open,
            wall2_home::wall2_moods,
            wall2_home::wall2_apply_mood,
            wall2_sonos::wall2_sonos_summary,
            wall2_sonos::wall2_sonos_play,
            wall2_sonos::wall2_sonos_preset,
            wall2_sonos::wall2_sonos_volume,
            wall2_sonos::wall2_sonos_pause_all,
            wall2_sonos::wall2_sonos_sleep,
            wall2_sonos::wall2_sonos_sleep_cancel,
            wall2_sonos::wall2_sonos_skip,
            wall2_sonos::wall2_sonos_art,
            wall2_sonos::wall2_sonos_favorites,
            wall2_sonos::wall2_sonos_favorite_play,
            wall2_meet::wall2_meet_next,
            wall2_meet::wall2_meet_day,
            wall2_meet::wall2_meet_sign_in,
            wall2_meet::wall2_meet_cancel_sign_in,
            wall2_meet::wall2_meet_join,
            wall2_meet::invite::wall2_meet_invite_action,
            wall2_meet::invite::wall2_meet_hold_invite,
            wall2_meet::wall2_open_event,
            wall2_meet::wall2_meet_open_status,
            wall2_meet::wall2_meet_sign_out,
            wall2_meet::wall2_meet_late,
            wall2_meet::wall2_meet_late_open_chat,
            wall2_meet::wall2_meet_dnd,
            wall2_meet::wall2_meet_dnd_read,
            wall2_meet::wall2_meet_teams_status,
            wall2_meet::wall2_meet_teams_allow,
            wall2_meet::wall2_meet_teams_remove,
            wall2_meet::brief_token::wall2_meet_brief_token_set,
            wall2_meet::brief_token::wall2_meet_brief_token_clear,
            wall2_meet::brief_token::wall2_meet_brief_token_status,
            wall2_meet::brief::wall2_meet_brief,
            wall2_meet::brief::wall2_meet_brief_open,
            wall2_meet::brief_v2::wall2_meet_brief_thread,
            wall2_meet::brief::wall2_meet_brief_ask,
            wall2_meet::brief::wall2_meet_brief_health,
            wall2_meet::ask::wall2_ask,
            wall2_meet::people::wall2_meet_person_action,
            wall2_meet::people::wall2_meet_person_address,
            wall2_meet::people::wall2_meet_person_contact,
            wall2_meet::people::wall2_meet_set_on_air,
            wall2_spotify::wall2_spotify_status,
            wall2_spotify::wall2_spotify_sign_in,
            wall2_spotify::wall2_spotify_cancel_sign_in,
            wall2_spotify::wall2_spotify_sign_out,
            wall2_youtube::wall2_youtube_status,
            wall2_youtube::wall2_youtube_set_client,
            wall2_youtube::wall2_youtube_forget_client,
            wall2_youtube::wall2_youtube_sign_in,
            wall2_youtube::wall2_youtube_cancel_sign_in,
            wall2_youtube::wall2_youtube_sign_out,
            wall2_youtube::wall2_youtube_playlists,
            wall2_youtube::wall2_youtube_items,
            wall2_youtube::wall2_youtube_liked,
            wall2_youtube::wall2_youtube_search,
            wall2_youtube::wall2_youtube_search_playlists,
            wall2_youtube::wall2_youtube_search_mixed,
            wall2_youtube::music_search::wall2_ytmusic_search,
            wall2_youtube::music_search::wall2_ytmusic_health,
            wall2_youtube::music_search::wall2_ytmusic_set_on,
            wall2_youtube::discover::wall2_ytmusic_discover,
            wall2_youtube::discover::wall2_ytmusic_discover_health,
            wall2_youtube::discover::wall2_ytmusic_discover_set_on,
            wall2_youtube::wall2_youtube_videos,
            wall2_youtube::wall2_youtube_list_info,
            wall2_youtube::channels::wall2_youtube_channel_feeds,
            wall2_youtube::channels::wall2_youtube_channel_resolve,
            wall2_youtube::channels::wall2_youtube_channel_info,
            wall2_youtube::channels::wall2_youtube_channel_playlists,
            wall2_youtube::post_auth::wall2_ytpost_accounts,
            wall2_youtube::post_auth::wall2_ytpost_set_client,
            wall2_youtube::post_auth::wall2_ytpost_forget_client,
            wall2_youtube::post_auth::wall2_ytpost_sign_in,
            wall2_youtube::post_auth::wall2_ytpost_cancel_sign_in,
            wall2_youtube::post_auth::wall2_ytpost_sign_out,
            wall2_youtube::post::wall2_ytpost_queue,
            wall2_youtube::post::wall2_ytpost_cancel,
            wall2_youtube::post::wall2_ytpost_result,
            wall2_youtube::post::wall2_ytpost_why,
            wall2_youtube::mood::wall2_youtube_mood,
            wall2_youtube_played::wall2_youtube_note_play,
            wall2_youtube_played::wall2_youtube_played,
            wall2_youtube_played::wall2_youtube_forget_played,
            wall2_youtube::live::wall2_ytlive_channel,
            wall2_youtube::live::wall2_ytlive_set_channel,
            wall2_youtube::live::wall2_ytlive_forget_channel,
            wall2_youtube::live::wall2_ytlive_status,
            wall2_youtube::live::wall2_ytlive_chat,
            wall2_youtube::live::wall2_ytlive_logos,
            wall2_spotify::wall2_spotify_playlists,
            wall2_spotify::wall2_spotify_albums,
            wall2_spotify::wall2_spotify_liked,
            wall2_spotify::wall2_spotify_recent,
            wall2_spotify::wall2_spotify_search,
            wall2_spotify::wall2_spotify_devices,
            wall2_spotify::wall2_spotify_play,
            wall2_spotify::wall2_spotify_start_status,
            wall2_spotify::wall2_spotify_cancel_start,
            wall2_spotify::wall2_spotify_transfer,
            wall2_spotify::wall2_spotify_seek,
            wall2_spotify::wall2_spotify_volume,
            wall2_spotify::wall2_spotify_pause,
            wall2_spotify::wall2_spotify_resume,
            wall2_spotify::wall2_spotify_next,
            wall2_spotify::wall2_spotify_previous,
            wall2_spotify::wall2_spotify_shuffle,
            wall2_spotify::wall2_spotify_repeat,
            // Wall 2 helper client and machine numbers
            wall2_omni::wall2_omni_summary,
            wall2_omni::wall2_open_session,
            wall2_omni::wall2_omni_merge,
            wall2_omni::wall2_focus_omnigent,
            wall2_omni::wall2_machines,
            wall2_power::wall2_idle_state,
            wall2_power::wall2_monitors_off,
            wall2_power::wall2_monitors_mode,
            wall2_power::wall2_display_state,
            wall2_signals::wall2_signals,
            wall2_signals::wall2_signals_report,
            wall2_arrange::wall2_arrange_status,
            wall2_arrange::wall2_arrange,
            wall2_arrange::wall2_arrange_preview,
            wall2_arrange::wall2_arrange_undo,
            wall2_keys::wall2_keys_summary,
            wall2_keys::wall2_keys_send,
            wall2_keys::wall2_keys_library,
            wall2_keys::wall2_keys_send_library,
            wall2_keys::wall2_call_front,
            wall2_studio_keys::wall2_studio_pick_start,
            wall2_studio_keys::wall2_studio_pick_status,
            wall2_studio_keys::wall2_studio_key,
            wall2_tools::wall2_open_keys_file,
            wall2_captures::wall2_captures_list,
            wall2_captures::wall2_captures_thumb,
            wall2_captures::wall2_captures_act,
            wall2_share::wall2_captures_share,
            wall2_share::wall2_share_key_status,
            wall2_share::wall2_share_key_set,
            wall2_share::wall2_share_key_forget,
            wall2_recent::wall2_recent_files,
            wall2_recent::wall2_recent_open,
            wall2_recent::wall2_recent_folder,
            wall2_recent::wall2_recent_preview,
            wall2_dictations::wall2_dictations,
            wall2_dictations::wall2_dictation_copy,
            list_audio_devices,
            start_audio_capture,
            stop_audio_capture,
            get_audio_levels,
            get_audio_status,
            set_audio_push,
            get_default_output_device,
            get_default_loopback_device,
            // Now Playing commands
            get_now_playing,
            wall2_media_playing,
            media_play_pause,
            media_next,
            media_previous,
            media_seek,
            media_toggle_shuffle,
            media_set_repeat_mode,
            media_cycle_repeat,
            // Recent Files commands
            get_recent_files,
            open_file,
            // System Stats commands
            open_task_manager,
            open_folder_in_explorer,
            copy_file_to_clipboard,
            open_volume_mixer,
            open_meeting_on_primary,
            open_in_outlook,
            open_edge_popup,
            open_focus_sessions,
            turn_off_monitors,
            // Do Not Disturb commands
            get_do_not_disturb,
            enable_do_not_disturb,
            disable_do_not_disturb,
            // Audio Mixer commands
            get_audio_sessions,
            set_audio_session_volume,
            toggle_audio_session_mute,
            toggle_all_microphones_mute,
            // Claude Stats command
            get_claude_stats,
            // LibreHardwareMonitor proxy
            get_system_stats,
            // OAuth callback server commands
            start_oauth_server,
            stop_oauth_server,
            is_oauth_server_running,
            // Microsoft OAuth token exchange (Origin-header-free proxy)
            exchange_oauth_code,
            refresh_oauth_token,
            // Google Maps commands
            get_drive_time,
            validate_address,
            // Persistent config storage
            save_widget_config,
            load_widget_config,
            wall2_omni::wall2_omni_days,
            wall2_omni::wall2_omni_day,
            wall2_omni::wall2_focus_day_session,
            wall2_spotify::wall2_spotify_tracks,
            wall2_spotify::wall2_spotify_queue,
            wall2_spotify::wall2_spotify_playback,
            wall2_spotify::wall2_spotify_heard,
            wall2_spotify_page::wall2_spotify_public_page,
            wall2_spotify::wall2_spotify_saved,
            wall2_spotify::wall2_spotify_save,
            wall2_desk::wall2_desk_house,
            wall2_desk::wall2_desk_rooms,
            wall2_desk::wall2_desk_security,
            wall2_desk::wall2_desk_clear_alerts,
            wall2_desk_token::wall2_desk_token_status,
            wall2_desk_token::wall2_desk_token_set,
            wall2_desk_token::wall2_desk_token_forget,
            wall2_studio::wall2_studio,
            wall2_studio::wall2_studio_preset,
            wall2_studio::wall2_studio_default,
            wall2_studio::wall2_studio_default_undo,
            wall2_studio::wall2_studio_restore,
            wall2_studio::wall2_studio_normal,
            wall2_studio::wall2_studio_group,
            wall2_studio::wall2_studio_look,
            wall2_studio::wall2_studio_keys,
            wall2_studio::wall2_office_moods,
            wall2_studio::wall2_office_mood,
            wall2_lightsync::wall2_lightsync_status,
            wall2_lightsync::wall2_lightsync_pair,
            wall2_lightsync::wall2_lightsync_forget,
            wall2_lightsync::wall2_lightsync_test,
            wall2_lightsync::wall2_lightsync_start,
            wall2_lightsync::wall2_lightsync_tune,
            wall2_lightsync::wall2_lightsync_stop,
            wall2_lightsync::wall2_lightsync_stop_all,
            wall2_lightsync::wall2_huesync_open,
            wall2_studio::wall2_office_off,
            wall2_studio::wall2_office_mood_nudge,
            wall2_onair::wall2_onair_show,
            wall2_stagepop_cmd::wall2_stagepop_status,
            wall2_recorder::wall2_recorder_status,
            wall2_stagepop_cmd::wall2_stagepop_send,
            wall2_stagepop_cmd::wall2_stagepop_studio,
            wall2_stagepop_cmd::wall2_stagepop_token,
            wall2_stagepop_cmd::wall2_stagepop_placement_set,
            wall2_onair::wall2_onair_mark,
            wall2_onair::wall2_onair_marks_today,
            wall2_onair::wall2_onair_open,
            wall2_onair::wall2_onair_save_notes,
            wall2_onair::wall2_onair_open_link,
            wall2_keylights_cmd::wall2_keylights_status,
            wall2_keylights_cmd::wall2_keylights_set_address,
            wall2_keylights_cmd::wall2_keylights_forget,
            wall2_keylights_cmd::wall2_keylights_test,
            wall2_keylights_cmd::wall2_keylights_read,
            wall2_keylights_cmd::wall2_keylights_set
        ])
        .setup(|app| {
            #[cfg(windows)]
            if let Some(window) = app_window(app.handle()) {
                if let Err(error) = window.with_webview(disable_webview_tracking_prevention) {
                    eprintln!("WebView2: failed to access native webview: {error}");
                }
            }
            let _ = APP_HANDLE.set(app.handle().clone());
            #[cfg(windows)]
            if let Some(window) = app_window(app.handle()) {
                match window.hwnd() {
                    Ok(hwnd) => {
                        if let Err(error) = display_watch::install(hwnd.0, on_display_state_change) {
                            eprintln!("[Display] lock/display watcher not installed: {error}");
                        }
                    }
                    Err(error) => eprintln!("[Display] no HWND for main window: {error}"),
                }
            }
            // === SYSTEM TRAY ===
            let show_item = MenuItem::with_id(app, "show", "Show Window", true, None::<&str>)?;
            let fullscreen_item = MenuItem::with_id(app, "fullscreen", "Toggle Fullscreen", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

            // Wall 2 is borderless on a fixed strip: no fullscreen toggle.
            let is_wall2 = app.get_webview_window(WALL2_LABEL).is_some();
            let items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = if is_wall2 {
                vec![&show_item, &separator, &quit_item]
            } else {
                vec![&show_item, &fullscreen_item, &separator, &quit_item]
            };
            let menu = Menu::with_items(app, &items)?;

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().cloned().unwrap())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    match event.id.as_ref() {
                        "show" => {
                            if let Some(window) = app_window(app) {
                                let _ = window.unminimize();
                                let _ = window.show();
                                USER_HIDDEN.store(false, Ordering::SeqCst);
                                #[cfg(windows)]
                                apply_webview_visibility(&window);
                                let _ = window.set_focus();
                            }
                        }
                        "fullscreen" => {
                            if let Some(window) = app.get_webview_window(MAIN_LABEL) {
                                if let Ok(is_fullscreen) = window.is_fullscreen() {
                                    let _ = window.set_fullscreen(!is_fullscreen);
                                    let _ = window.set_decorations(is_fullscreen);
                                    // Hide from taskbar when fullscreen (show only in system tray)
                                    let _ = window.set_skip_taskbar(!is_fullscreen);
                                }
                            }
                        }
                        "quit" => {
                            #[cfg(windows)]
                            wall2_power::shutdown();
                            wall2_signals::shutdown();
                            wall2_lightsync::shutdown();
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app_window(app) {
                            let _ = window.unminimize();
                            let _ = window.show();
                            USER_HIDDEN.store(false, Ordering::SeqCst);
                            #[cfg(windows)]
                            apply_webview_visibility(&window);
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;

            // === POSITION WINDOW ON MONITOR 2 ===
            use windows::Win32::Foundation::{BOOL, LPARAM, RECT};
            use windows::Win32::Graphics::Gdi::{
                EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
            };

            if let Some(window) = app.get_webview_window(MAIN_LABEL) {
                // Enumerate monitors
                static mut MONITOR_LIST: Vec<HMONITOR> = Vec::new();

                unsafe {
                    MONITOR_LIST.clear();
                }

                unsafe extern "system" fn startup_monitor_callback(
                    hmonitor: HMONITOR,
                    _hdc: HDC,
                    _lprect: *mut RECT,
                    _lparam: LPARAM,
                ) -> BOOL {
                    MONITOR_LIST.push(hmonitor);
                    BOOL(1)
                }

                unsafe {
                    let _ =
                        EnumDisplayMonitors(None, None, Some(startup_monitor_callback), LPARAM(0));
                }

                unsafe {
                    println!("[Startup] Found {} monitors", MONITOR_LIST.len());

                    // Target monitor 2 (index 1)
                    let target_index = 1;
                    if target_index < MONITOR_LIST.len() {
                        let mut monitor_info = MONITORINFO {
                            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                            ..Default::default()
                        };

                        if GetMonitorInfoW(MONITOR_LIST[target_index], &mut monitor_info).as_bool()
                        {
                            let x = monitor_info.rcWork.left;
                            let y = monitor_info.rcWork.top;
                            println!(
                                "[Startup] Positioning window on monitor 2 at ({}, {})",
                                x, y
                            );
                            let _ = window.set_position(tauri::Position::Physical(
                                tauri::PhysicalPosition { x, y },
                            ));
                        }
                    } else {
                        println!("[Startup] Monitor 2 not found, using default position");
                    }
                }
            }

            if let Some(window) = app.get_webview_window(WALL2_LABEL) {
                wall2_window::start_log(app.path().app_log_dir().ok());
                wall2_meet::start_log(app.path().app_log_dir().ok());
                wall2_outlook_log::start_log(app.path().app_log_dir().ok());
                wall2_spotify::start_log(app.path().app_log_dir().ok());
                wall2_youtube::start_log(app.path().app_log_dir().ok());
                wall2_signals::start(app.handle().clone(), app.path().app_log_dir().ok());
                wall2_sonos_log::start(app.path().app_log_dir().ok());
                wall2_media::start_log(app.path().app_log_dir().ok());
                wall2_weather::start_log(app.path().app_log_dir().ok());
                wall2_keylights_cmd::start_log(app.path().app_log_dir().ok());
                wall2_stagepop_cmd::start(app.handle().clone());
                #[cfg(windows)]
                {
                    start_displays_worker();
                    wall2_power::start_idle_poller(app.handle().clone());
                    display_watch::set_on_displays_changed(on_displays_changed);
                    wall2_window::install_guard(&window);
                    // Place hidden, show, place again (see wall2_window.rs).
                    wall2_window::startup(&window);
                    wall2_window::delayed_checks(app.handle(), WALL2_LABEL);
                }
                // Non-Windows dev builds: no placement, but never stay hidden.
                #[cfg(not(windows))]
                let _ = window.show();
                // The window was created hidden, so Resized events during placement
                // marked it user hidden. Clear that or the WebView stays dark.
                USER_HIDDEN.store(false, Ordering::SeqCst);
                #[cfg(windows)]
                apply_webview_visibility(&window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if window.label() == WALL2_LABEL {
                wall2_window::log_window_event(window, event);
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    wall2_power::shutdown();
                    wall2_signals::shutdown();
                    wall2_lightsync::shutdown();
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Minimize to tray instead of closing
                let _ = window.hide();
                USER_HIDDEN.store(true, Ordering::SeqCst);
                #[cfg(windows)]
                if let Some(webview) = window.get_webview_window(window.label()) {
                    apply_webview_visibility(&webview);
                }
                api.prevent_close();
            } else if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)) {
                // WebView2 does not inherit its parent window's visibility.
                // Lock and display-off are folded in by apply_webview_visibility,
                // so the focus event that follows an unlock cannot wake the
                // WebView early, and one that fires while locked keeps it asleep.
                let user_visible = window.is_visible().unwrap_or(true)
                    && !window.is_minimized().unwrap_or(false);
                USER_HIDDEN.store(!user_visible, Ordering::SeqCst);
                #[cfg(windows)]
                if let Some(webview) = window.get_webview_window(window.label()) {
                    apply_webview_visibility(&webview);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Not Windows: the app is Windows only; this build exists so the unit tests run on Linux.
#[cfg(not(windows))]
pub fn run() {
    eprintln!("Widget Wall runs on Windows only.");
}

#[cfg(test)]
mod tests {
    use super::{extract_app_name, fallback_app_name, old_window_only, seek_ticks, shuffle_target, parse_dnd_mode, widget_config_gate, widget_config_key_ok};

    #[test]
    fn seek_ticks_clamps_bad_positions() {
        assert_eq!(seek_ticks(f64::NAN), 0);
        assert_eq!(seek_ticks(-5.0), 0);
        assert_eq!(seek_ticks(f64::INFINITY), 0);
        assert_eq!(seek_ticks(0.0), 0);
        assert_eq!(seek_ticks(1.5), 15_000_000);
    }

    #[test]
    fn shuffle_sets_the_asked_state_or_flips() {
        // Wall 2 names the state it shows; the first wall sends none and gets a flip.
        assert!(shuffle_target(Some(true), true));
        assert!(!shuffle_target(Some(false), true));
        assert!(shuffle_target(Some(true), false));
        assert!(shuffle_target(None, false));
        assert!(!shuffle_target(None, true));
    }

    #[test]
    fn now_playing_from_an_older_reply_cannot_shuffle_or_repeat() {
        let info: super::NowPlayingInfo = serde_json::from_value(serde_json::json!({
            "title": null, "artist": null, "album": null, "album_art_base64": null, "album_art_mime": null,
            "playback_status": "playing", "source_app": null, "position_seconds": null, "duration_seconds": null,
            "shuffle_active": true, "repeat_mode": "list", "source_app_id": null, "art_key": null
        }))
        .unwrap();
        assert!(!info.can_shuffle && !info.can_repeat);
        let out = serde_json::to_value(super::NowPlayingInfo { can_shuffle: true, ..Default::default() }).unwrap();
        assert_eq!(out["can_shuffle"], true);
        assert_eq!(out["can_repeat"], false);
    }

    #[test]
    fn widget_config_keys_never_leave_the_config_folder() {
        for bad in ["..\\x", "../x", "C:\\x", "C:x", "a/b", "a\\b", "a.b", "feeds.json", "a\0b", "", " a", "a b", "caf\u{e9}"] {
            assert!(!widget_config_key_ok(bad), "{bad:?} must be refused");
        }
        assert!(!widget_config_key_ok(&"a".repeat(65)));
        assert!(widget_config_key_ok(&"a".repeat(64)));
        for good in ["countdown-config", "focus-timer-config", "msal_token_hc", "A9_-z"] {
            assert!(widget_config_key_ok(good), "{good:?} must be allowed");
        }
    }

    #[test]
    fn widget_config_keys_are_never_device_names() {
        for bad in ["CON", "con", "Prn", "aux", "NUL", "nul", "COM1", "com9", "LPT1", "lpt9", "Com5"] {
            assert!(!widget_config_key_ok(bad), "{bad:?} must be refused");
        }
        for good in ["CONFIG", "console", "COM", "COM0", "COM10", "LPT", "nul-x", "aux_1", "com1x"] {
            assert!(widget_config_key_ok(good), "{good:?} must be allowed");
        }
    }

    #[test]
    fn file_commands_are_for_the_old_window_only() {
        assert_eq!(old_window_only("wall2"), Err("forbidden".to_string()));
        assert_eq!(old_window_only("other"), Err("forbidden".to_string()));
        assert_eq!(old_window_only(""), Err("forbidden".to_string()));
        assert_eq!(old_window_only("main"), Ok(()));
    }

    #[test]
    fn widget_config_is_for_the_old_window_only() {
        assert_eq!(widget_config_gate("wall2", "countdown-config"), Err("forbidden".to_string()));
        assert_eq!(widget_config_gate("other", "countdown-config"), Err("forbidden".to_string()));
        assert_eq!(widget_config_gate("main", "..\\feeds"), Err("invalid key".to_string()));
        assert_eq!(widget_config_gate("main", "countdown-config"), Ok(()));
    }

    #[test]
    fn app_names_never_say_app() {
        assert_eq!(extract_app_name("Spotify.exe"), "Spotify");
        assert_eq!(extract_app_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"), "Spotify");
        assert_eq!(extract_app_name("MSEdge"), "Edge");
        assert_eq!(fallback_app_name("Vendor.PlayerName_abc123xyz!App"), "PlayerName");
        assert_eq!(fallback_app_name("Vendor.PlayerName_abc123xyz!Player"), "Player");
        assert_eq!(fallback_app_name(r"C:\Program Files\Tool\tool.exe"), "tool");
        assert_eq!(fallback_app_name("foobar2000.exe"), "foobar2000");
        assert_eq!(fallback_app_name("App"), "Media player");
        assert_eq!(fallback_app_name("x_y!App"), "x");
    }

    #[test]
    fn dnd_mode_parses_profile_number() {
        assert_eq!(parse_dnd_mode("0\r\n"), Some(false));
        assert_eq!(parse_dnd_mode("1\r\n"), Some(true));
        assert_eq!(parse_dnd_mode(" 2 "), Some(true));
        assert_eq!(parse_dnd_mode(""), None);
        assert_eq!(parse_dnd_mode("garbage"), None);
    }
}
