import { randomUUID } from "crypto";
import { NSRPC } from "./NonstrictRPC.js";
import { EventEmitter } from "events";
import { AppleDevice, Bounds, Camera, Display, Microphone, RunningApplication, Window } from "./RecordKit.js";
import type { RecordKitErrorCode } from "./Errors.js";

/**
 * Converts RPC audio buffer data to AudioStreamBuffer format
 * @internal
 */
function convertRPCParamsToAudioStreamBuffer(params: any): AudioStreamBuffer | null {
  try {
    // params is the AudioBufferData directly from Swift
    const rawAudioBuffer = params as any;

    if (!rawAudioBuffer || !Array.isArray(rawAudioBuffer.channelData)) {
      console.error('RecordKit: Invalid audio buffer received from RPC');
      return null;
    }

    const channelData: Float32Array[] = [];

    for (const base64Data of rawAudioBuffer.channelData) {
      if (typeof base64Data !== 'string') {
        console.error('RecordKit: Invalid base64 data received');
        return null;
      }

      // Decode base64 to binary data
      const binaryString = atob(base64Data);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      // Convert bytes to Float32Array
      const float32Array = new Float32Array(bytes.buffer);
      channelData.push(float32Array);
    }

    const audioStreamBuffer: AudioStreamBuffer = {
      sampleRate: rawAudioBuffer.sampleRate,
      numberOfChannels: rawAudioBuffer.numberOfChannels,
      numberOfFrames: rawAudioBuffer.numberOfFrames,
      channelData: channelData
    };

    return audioStreamBuffer;
  } catch (error) {
    console.error('RecordKit: Error processing audio stream buffer:', error);
    return null;
  }
}

/**
 * Registers the per-segment callback of a {@link JSONOutputOptions} (if any) as an RPC closure,
 * replacing the function with the closure target so the options object can be serialized.
 * @internal
 */
function registerJSONOutputSegmentCallback(output: JSONOutputOptions | undefined, rpc: NSRPC, object: Recorder, prefix: string) {
  if (output && output.output == 'segmented' && output.segmentCallback) {
    const segmentHandler = output.segmentCallback;
    (output as any).segmentCallback = rpc.registerClosure({
      handler: (params) => { segmentHandler(params.path as string) },
      prefix,
      lifecycle: object
    });
  }
}

/**
 * @group Recording
 */
export class Recorder extends EventEmitter {
  private readonly rpc: NSRPC;
  private readonly target: string;

  /**
   * Decides whether the recording continues. Called with all active {@link Signal}s every time
   * that set changes, right after the `signals` event.
   *
   * Return `'continue'` or `'abort'`, or nothing to let RecordKit decide: each {@link SignalKind}
   * documents whether the recording continues or is aborted by default.
   * An aborted recording emits `abort` with an `interrupted` reason. A handler that throws gets the
   * default action. Return right away: to decide later, for example after asking the user, return
   * `'continue'` and call `stop()` once decided.
   */
  onSignalsChanged?: (signals: Signal[]) => SignalAction | void;

  /** @ignore */
  static async newInstance(rpc: NSRPC, schema: {
    output_directory?: string
    items: RecorderSchemaItem[]
    settings?: RecorderSettings
  }): Promise<Recorder> {
    const target = 'Recorder_' + randomUUID();
    const object = new Recorder(rpc, target);

    schema.items.forEach(item => {
      if (item.type == 'webcam') {
        if (typeof item.camera != 'string') {
          item.camera = item.camera.id
        }
        if (typeof item.microphone != 'string') {
          item.microphone = item.microphone.id
        }
        if (item.output == 'segmented' && item.segmentCallback) {
          const segmentHandler = item.segmentCallback;
          (item as any).segmentCallback = rpc.registerClosure({
            handler: (params) => { segmentHandler(params.path as string) },
            prefix: 'Webcam.onSegment',
            lifecycle: object
          });
        }
      }
      if (item.type == 'display') {
        if (typeof item.display != 'number') {
          item.display = item.display.id
        }
        if (item.output == 'segmented' && item.segmentCallback) {
          const segmentHandler = item.segmentCallback;
          (item as any).segmentCallback = rpc.registerClosure({
            handler: (params) => { segmentHandler(params.path as string) },
            prefix: 'Display.onSegment',
            lifecycle: object
          });
        }
        registerJSONOutputSegmentCallback(item.inputEventsOutput, rpc, object, 'Display.onInputEventsSegment')
      }
      if (item.type == 'windowBasedCrop') {
        if (typeof item.window != 'number') {
          item.window = item.window.id
        }
        if (item.output == 'segmented' && item.segmentCallback) {
          const segmentHandler = item.segmentCallback;
          (item as any).segmentCallback = rpc.registerClosure({
            handler: (params) => { segmentHandler(params.path as string) },
            prefix: 'Window.onSegment',
            lifecycle: object
          });
        }
        registerJSONOutputSegmentCallback(item.inputEventsOutput, rpc, object, 'WindowBasedCrop.onInputEventsSegment')
      }
      if (item.type == 'desktopIndependentWindow') {
        if (typeof item.window != 'number') {
          item.window = item.window.id
        }
        if (item.output == 'segmented' && item.segmentCallback) {
          const segmentHandler = item.segmentCallback;
          (item as any).segmentCallback = rpc.registerClosure({
            handler: (params) => { segmentHandler(params.path as string) },
            prefix: 'DesktopIndependentWindow.onSegment',
            lifecycle: object
          });
        }
        registerJSONOutputSegmentCallback(item.inputEventsOutput, rpc, object, 'DesktopIndependentWindow.onInputEventsSegment')
      }
      if (item.type == 'appleDeviceStaticOrientation') {
        if (typeof item.device != 'string') {
          item.device = item.device.id
        }
      }
      if (item.type == 'appleDevice') {
        if (typeof item.device != 'string') {
          item.device = item.device.id
        }
      }
      if (item.type == 'systemAudio') {
        if (item.output == 'segmented' && item.segmentCallback) {
          const segmentHandler = item.segmentCallback;
          (item as any).segmentCallback = rpc.registerClosure({
            handler: (params) => { segmentHandler(params.path as string) },
            prefix: 'SystemAudio.onSegment',
            lifecycle: object
          });
        }
        if (item.output == 'stream' && item.streamCallback) {
          const streamHandler = item.streamCallback;
          (item as any).streamCallback = rpc.registerClosure({
            handler: (params) => {
              const audioBuffer = convertRPCParamsToAudioStreamBuffer(params);
              if (audioBuffer) {
                streamHandler(audioBuffer);
              }
            },
            prefix: 'SystemAudioStream.onAudioBuffer',
            lifecycle: object
          });
        }
      }
      if (item.type == 'applicationAudio') {
        if (item.output == 'segmented' && item.segmentCallback) {
          const segmentHandler = item.segmentCallback;
          (item as any).segmentCallback = rpc.registerClosure({
            handler: (params) => { segmentHandler(params.path as string) },
            prefix: 'ApplicationAudio.onSegment',
            lifecycle: object
          });
        }
        if (item.output == 'stream' && item.streamCallback) {
          const streamHandler = item.streamCallback;
          (item as any).streamCallback = rpc.registerClosure({
            handler: (params) => {
              const audioBuffer = convertRPCParamsToAudioStreamBuffer(params);
              if (audioBuffer) {
                streamHandler(audioBuffer);
              }
            },
            prefix: 'ApplicationAudioStream.onAudioBuffer',
            lifecycle: object
          });
        }
      }
      if (item.type == 'microphone') {
        if (typeof item.microphone != 'string') {
          item.microphone = item.microphone.id
        }
        if (item.output == 'segmented' && item.segmentCallback) {
          const segmentHandler = item.segmentCallback;
          (item as any).segmentCallback = rpc.registerClosure({
            handler: (params) => { segmentHandler(params.path as string) },
            prefix: 'Microphone.onSegment',
            lifecycle: object
          });
        }
        if (item.output == 'stream' && item.streamCallback) {
          const streamHandler = item.streamCallback;
          (item as any).streamCallback = rpc.registerClosure({
            handler: (params) => {
              const audioBuffer = convertRPCParamsToAudioStreamBuffer(params);
              if (audioBuffer) {
                streamHandler(audioBuffer);
              }
            },
            prefix: 'MicrophoneStream.onAudioBuffer',
            lifecycle: object
          });
        }
      }
    })

    const weakRefObject = new WeakRef(object);
    const onAbortInstance = rpc.registerClosure({
      handler: (params) => { weakRefObject.deref()?.emit('abort', params as AbortReason) },
      prefix: 'Recorder.onAbort',
      lifecycle: object
    });
    const onSignalsChangedInstance = rpc.registerClosure({
      handler: (params) => {
        const signals = (params as { signals: Signal[] }).signals;
        const recorder = weakRefObject.deref();
        recorder?.emit('signals', signals);
        return { action: recorder?.onSignalsChanged?.(signals) ?? null };
      },
      prefix: 'Recorder.onSignalsChanged',
      lifecycle: object
    });

    await rpc.initialize({
      target,
      type: 'Recorder',
      params: { schema, onAbortInstance, onSignalsChangedInstance },
      lifecycle: object
    });

    return object
  }

  /** @ignore */
  constructor(rpc: NSRPC, target: string) {
    super();
    this.rpc = rpc;
    this.target = target;
  }

  /**
   * Prepares the recording session for instant recording, allocating resources and validating the
   * configuration.
   *
   * Preparing ahead of time lets {@link start} begin recording instantly; without it, starting incurs
   * a setup delay.
   *
   * @returns The expected {@link BundleInfo} describing the file assets that will be produced by this
   * recording, allowing you to inspect the planned output (filenames, asset types, sizes) before
   * recording starts.
   */
  async prepare(): Promise<BundleInfo> {
    return await this.rpc.perform({ target: this.target, action: 'prepare' }) as BundleInfo;
  }

  /**
   * Starts recording. If the session was not already {@link prepare}d this performs setup first,
   * incurring a short delay; call {@link prepare} ahead of time to start instantly.
   */
  async start() {
    await this.rpc.perform({ target: this.target, action: 'start' });
  }

  /**
   * Pauses the recording. The capture hardware remains active so recording can be resumed quickly.
   *
   * Call {@link resume} to continue recording, or {@link stop} to finish.
   */
  async pause() {
    await this.rpc.perform({ target: this.target, action: 'pause' });
  }

  /**
   * Resumes a recording that was previously paused with {@link pause}.
   */
  async resume() {
    await this.rpc.perform({ target: this.target, action: 'resume' });
  }

  /**
   * Stops the recording, finalizes the output files, and returns the {@link RecordingResult}
   * describing the completed bundle. The recorder cannot be reused after stopping.
   *
   * @remarks Known limitation: when the recording failed, the returned promise rejects with the
   * failure but the partial recording result is not available over the RPC bridge (the Swift API
   * surfaces it as `PartialResultError`). Any partially-written files do remain on disk in the
   * bundle inside the schema's `output_directory`.
   */
  async stop(): Promise<RecordingResult> {
    return await this.rpc.perform({ target: this.target, action: 'stop' }) as RecordingResult;
  }

  /**
   * Cancels the recording and releases its resources without finalizing output. Use this to discard
   * an in-progress or prepared recording; call {@link stop} instead to keep the result.
   */
  async cancel() {
    await this.rpc.manualRelease(this.target)
  }
}

/**
 * Typed event overloads for {@link Recorder}. Declaration-merges with the class so that
 * `recorder.on('abort', reason => …)` receives a typed {@link AbortReason} instead of `any`.
 *
 * @group Recording
 */
export interface Recorder {
  /** Fires when the recording is aborted by an error or a system interruption. */
  on(event: 'abort', listener: (reason: AbortReason) => void): this;
  /** @see {@link Recorder.on} */
  once(event: 'abort', listener: (reason: AbortReason) => void): this;
  /** @see {@link Recorder.on} */
  off(event: 'abort', listener: (reason: AbortReason) => void): this;
  /** @see {@link Recorder.on} */
  emit(event: 'abort', reason: AbortReason): boolean;

  /**
   * Fires whenever the set of active {@link Signal}s changes, with all signals active at that
   * moment. An empty array means everything is healthy again. Events are asynchronous, so one can
   * still arrive just after {@link Recorder.stop} resolved; the last one is always an empty array.
   */
  on(event: 'signals', listener: (signals: Signal[]) => void): this;
  /** @see {@link Recorder.on} */
  once(event: 'signals', listener: (signals: Signal[]) => void): this;
  /** @see {@link Recorder.on} */
  off(event: 'signals', listener: (signals: Signal[]) => void): this;
  /** @see {@link Recorder.on} */
  emit(event: 'signals', signals: Signal[]): boolean;
}

/**
 * Settings that apply to the whole recording session.
 *
 * @group Recording
 */
export interface RecorderSettings {
  /**
   * Specifies if RecordKit is allowed to do frame reordering in video files. Defaults to `true`.
   *
   * When enabled, to achieve the best compression some video encoders can reorder frames and
   * generate B-frames.
   */
  allowFrameReordering?: boolean
  /**
   * Whether a successful recording updates the user's preferred devices for the sources it used.
   * Defaults to `true`.
   *
   * When enabled, starting a recording sets the devices in the schema as the user's preferred
   * devices (for the device types that support this).
   */
  updatesUserPreferred?: boolean
  /** Target duration, in whole seconds, of each audio segment when using segmented output. Defaults to `6`. Fractional values are not supported. */
  audioSegmentDuration?: number
  /** Target duration, in whole seconds, of each video segment when using segmented output. Defaults to `2`. Fractional values are not supported. */
  videoSegmentDuration?: number
  /**
   * Maximum interval, in seconds, between keyframes in the video stream. Defaults to no forced
   * interval.
   *
   * When set, the encoder places a keyframe at least every this many seconds. The frame-count based
   * maximum keyframe interval is computed automatically from the video frame rate. When omitted, the
   * encoder uses its default keyframe-placement heuristic.
   */
  keyframeIntervalDuration?: number
  /**
   * Free disk space, in bytes, below which a running recording raises an `insufficientDiskSpace`
   * {@link Signal}. Defaults to `104857600` (100 MB).
   *
   * While recording, RecordKit periodically checks the actual available capacity of the volume the
   * recording is written to (purgeable/opportunistic space is not counted). Shortly after the
   * available capacity drops below this threshold the signal is raised, on which the recording is
   * aborted with an `insufficientDiskSpace` error by default. Keep it high enough to absorb whatever
   * is still written between two checks and to leave room to finalize the recording.
   * Set to `0` to never raise the signal (record until the disk is full), which may result in a
   * corrupt recording. A `lowDiskSpaceThreshold` keeps being reported either way.
   *
   * @see {@link RecorderSettings.lowDiskSpaceThreshold}, the higher threshold that warns.
   */
  insufficientDiskSpaceThreshold?: number
  /**
   * Free disk space, in bytes, below which a recording raises a `lowDiskSpace` {@link Signal}.
   * Defaults to `157286400` (150 MB).
   *
   * Checked periodically while recording. The signal by default doesn't interrupt anything, so your
   * app can warn the user, and clears again once enough space is freed up. Also checked once during
   * `prepare()`, which fails with an `insufficientDiskSpace` error when the volume is already below
   * it: a recording isn't started when it would warn right away.
   *
   * Set this higher than `insufficientDiskSpaceThreshold` so there is room to warn before the
   * recording is aborted at that lower threshold. Set to `0` to disable both the prepare-time check
   * and the signal.
   */
  lowDiskSpaceThreshold?: number
  /**
   * How long, in seconds, a microphone or system audio item has to deliver no audio while
   * recording before a `noAudio` {@link Signal} is raised for it. Defaults to `10`.
   *
   * No audio means only digital silence, or no audio at all. Only recording time counts, so time
   * before the recording starts and while it is paused doesn't, and neither does time a microphone
   * is muted or disconnected or a recorded application is closed. The signal clears as soon as audio
   * arrives again.
   * Set to `0` to never raise the signal.
   */
  noAudioDuration?: number
  /**
   * How long, in seconds, a camera or Apple device has to deliver no video frames while recording
   * before a `noVideo` {@link Signal} is raised for it. Defaults to `10`.
   *
   * Only recording time counts, so time before the recording starts and while it is paused doesn't,
   * and neither does time the source is disconnected or its capture failed. The signal clears as
   * soon as a frame arrives.
   * Set to `0` to never raise the signal.
   */
  noVideoDuration?: number
  /**
   * Whether recordings are written so their files stay readable after a crash. Defaults to `true`.
   *
   * When enabled, media files are written in fragments of one second while recording, so a crash,
   * force quit or kill loses about the last second. A recording that stops normally produces the
   * same files, slightly larger. Set to `false` to write unfragmented files, which a crash leaves
   * unreadable.
   */
  crashRecovery?: boolean
}

/**
 * @group Recording
 */
export type RecorderSchemaItem =
  | WebcamSchema
  | DisplaySchema
  | WindowBasedCropSchema
  | DesktopIndependentWindowSchema
  | AppleDeviceStaticOrientationSchema
  | AppleDeviceSchema
  | SystemAudioSchema
  | ApplicationAudioSchema
  | MicrophoneSchema

/**
 * A width/height pair. The unit (pixels or points) depends on the consuming API — see the
 * documentation of the specific method or option that takes this value.
 *
 * @group Recording Schemas
 */
export interface Size {
  width: number
  height: number
}

/**
 * Content that can be excluded from a screen recording.
 *
 * - `currentProcess`: Exclude the windows of the process hosting the recorder from the recording.
 * - `screenRecordingIndicator`: Exclude the orange screen-recording indicator from the recording.
 *
 * @remarks From Electron the process hosting the recorder is the bundled `recordkit-rpc` helper,
 * not your app — so `currentProcess` does not exclude your app's own windows. To exclude those,
 * pass your process IDs (e.g. `process.pid`) via the schema item's `excludedProcessIDs`.
 *
 * @group Recording Schemas
 */
export type ScreenRecordingExcludeOption = 'currentProcess' | 'screenRecordingIndicator'

/**
 * Output configuration for JSON sidecar files such as the mouse/keyboard input-event log.
 *
 * - `singleFile`: Write all events to a single JSON file (optionally named via `filename`).
 * - `segmented`: Write events to multiple segmented JSON files; `segmentCallback` is invoked with the
 *   path of each segment as it is written to disk.
 *
 * @group Recording Schemas
 */
export type JSONOutputOptions =
  | { output?: 'singleFile', filename?: string }
  | { output: 'segmented', filenamePrefix?: string, segmentCallback?: (url: string) => void }

interface WebcamSchemaBase {
  type: 'webcam'
  /** The camera to record, either a {@link Camera} or its `id`. */
  camera: Camera | string
  /** The microphone to record alongside the camera, either a {@link Microphone} or its `id`. */
  microphone: Microphone | string
  /** Caps the output video to at most these dimensions (in pixels), preserving aspect ratio. */
  maxVideoDimensions?: Size
  /** Video codec for the recording. Defaults to 'h264'. */
  videoCodec?: VideoCodec
  /**
   * When `true`, leaves the camera's active format/configuration untouched instead of letting
   * RecordKit reconfigure the device for the requested recording. Defaults to `false`.
   */
  preserveActiveCameraConfiguration?: boolean
  /** Record only the left channel of the microphone (useful for mono lavalier mics). Defaults to `false`. */
  leftAudioChannelOnly?: boolean
  /** Delay applied to the microphone audio relative to the video, in seconds, to correct lip-sync. Defaults to `0`. */
  audioDelay?: number
  /** Echo cancellation applied to the microphone audio. Defaults to `'off'`. */
  echoCancellation?: EchoCancellation
  /** Background blur applied to the camera video. Defaults to `'off'`. */
  backgroundBlur?: BackgroundBlur
}

/**
 * Creates a recorder item for a webcam movie file, using the provided microphone and camera. Output is stored in a RecordKit bundle.
 *
 * @group Recording Schemas
 */
export type WebcamSchema =
  | (WebcamSchemaBase & {
      output?: 'singleFile'
      filename?: string
    })
  | (WebcamSchemaBase & {
      output: 'segmented'
      filenamePrefix?: string
      segmentCallback?: (url: string) => void
    })

/**
 * Acoustic echo cancellation applied to microphone audio. Captures system/playback audio via Core
 * Audio process taps and removes it from the microphone signal in real time using WebRTC AEC3.
 *
 * - `'off'`: No echo cancellation (default).
 * - `'aggressive'`: Maximum echo removal at the cost of speech quality — aggressive suppression,
 *   high-pass filter, and residual echo gate at 16 kHz. Optimized for speech-to-text pipelines where
 *   echo removal matters more than audio fidelity.
 * - `'balanced'`: Balanced echo removal that preserves speech quality — balanced suppression with
 *   high-pass filter but no residual echo gate at 48 kHz. Optimized for recording pipelines where
 *   audio fidelity is more important than pure echo removal.
 * - An object for full control over the AEC3 configuration; omitted fields default to the `'balanced'`
 *   preset.
 *
 * @remarks Requires macOS 14.2 or later (Core Audio process taps). On older versions, preparing the
 * recorder fails with a `configurationNotSupported` error.
 *
 * @group Recording Schemas
 */
export type EchoCancellation =
  | 'off'
  | 'aggressive'
  | 'balanced'
  | {
      /**
       * Sample rate the echo canceller runs at, in Hz. Defaults to `48000`. 16 kHz is sufficient for
       * speech-to-text; 48 kHz preserves full audio fidelity.
       */
      sampleRate?: 16000 | 32000 | 48000
      /**
       * Echo suppression mode. Defaults to `'balanced'`.
       *
       * - `'balanced'`: Conservative suppression that allows AEC3's transparent mode (passes audio
       *   through unchanged when no echo is detected) and protects near-end speech during double-talk.
       *   Best where speech naturalness matters.
       * - `'aggressive'`: Disables near-end speech detection so echo is suppressed even during
       *   double-talk; removes ~2 dB more echo but attenuates speech by 3-5 dB.
       */
      suppressionMode?: 'balanced' | 'aggressive'
      /**
       * Apply a high-pass filter on the capture signal to remove DC offset and low-frequency noise
       * that can interfere with the adaptive filter. Defaults to `true`.
       */
      highPassFilter?: boolean
      /**
       * Apply a post-AEC3 gate that attenuates output when the speaker is active but output is quiet
       * (likely residual echo, not speech). Catches echo the suppressor misses, at the cost of
       * occasional clipping of quiet speech. Defaults to `false`.
       */
      residualEchoGate?: boolean
    }

/**
 * Background blur applied to camera video. The person is segmented from each frame using Apple's
 * Vision person segmentation and composited over a Gaussian-blurred copy of the background, keeping
 * the foreground subject sharp while blurring the background.
 *
 * - `'off'`: No background blur (default).
 * - `'balanced'`: Default-quality blur with a moderate background blur radius and soft mask edges.
 * - `'fast'`: Faster, lower-quality blur for lower-end hardware.
 * - An object for full control over the Vision-based configuration; omitted fields default to the
 *   `'balanced'` preset.
 *
 * @group Recording Schemas
 */
export type BackgroundBlur =
  | 'off'
  | 'balanced'
  | 'fast'
  | {
      /**
       * Trade-off between segmentation speed and accuracy. Defaults to `'balanced'`.
       *
       * - `'accurate'`: Best segmentation quality, highest cost.
       * - `'balanced'`: Default trade-off between quality and cost.
       * - `'fast'`: Lowest cost, suitable for real-time on lower-end hardware.
       */
      quality?: 'accurate' | 'balanced' | 'fast'
      /**
       * Sigma for the Gaussian blur applied to the background. Larger values produce a stronger blur;
       * `0` disables the blur (the background is the original image). Defaults to `10`.
       */
      blurRadius?: number
      /**
       * Sigma for the Gaussian blur applied to the segmentation mask to soften foreground/background
       * transitions; `0` keeps the raw mask edges. Defaults to `3`.
       */
      featherRadius?: number
    }

interface DisplaySchemaBase {
  type: 'display'
  /** The display to record, either a {@link Display} or its numeric id. */
  display: Display | number // UInt32
  /** Crop rectangle (in points, top-left origin) within the display. Defaults to the full display. */
  crop?: Bounds
  /**
   * Content to exclude from the recording. Defaults to `['currentProcess', 'screenRecordingIndicator']`.
   * Pass an explicit (possibly empty) array to override the default.
   */
  excludeOptions?: ScreenRecordingExcludeOption[]
  /** Process IDs of applications to exclude from the recording. */
  excludedProcessIDs?: number[] // Int32
  /** Color space for the recording. Defaults to 'sRGB'. Note: 'displayP3' requires 'hevc' video codec. */
  colorSpace?: ColorSpace
  /** Minimum interval between frames, in seconds. Caps the frame rate (e.g. `1/30` for 30 fps). Defaults to uncapped. */
  minimumFrameInterval?: number
  /** Caps the output video to at most these dimensions (in pixels), preserving aspect ratio. */
  maxVideoDimensions?: Size
  /** Video codec for the recording. Defaults to 'h264'. */
  videoCodec?: VideoCodec
  /** Whether to draw the mouse cursor into the recording. Defaults to `true`. */
  shows_cursor?: boolean
  /** Whether to capture mouse input events into a JSON sidecar file. Defaults to `false`. */
  mouse_events?: boolean
  /** Whether to capture keyboard input events into a JSON sidecar file. Defaults to `false`. */
  keyboard_events?: boolean
  /** Output configuration for the mouse/keyboard input-event JSON sidecar files. */
  inputEventsOutput?: JSONOutputOptions
  /** Whether to also record the display's audio. Defaults to `false`. */
  include_audio?: boolean
}

/**
 * Creates a recorder item for recording a single display. Output is stored in a RecordKit bundle.
 *
 * @group Recording Schemas
 */
export type DisplaySchema =
  | (DisplaySchemaBase & {
      output?: 'singleFile'
      filename?: string
    })
  | (DisplaySchemaBase & {
      output: 'segmented'
      filenamePrefix?: string
      segmentCallback?: (url: string) => void
    })

interface WindowBasedCropSchemaBase {
  type: 'windowBasedCrop'
  /** The window to record, either a {@link Window} or its numeric id. */
  window: Window | number // UInt32
  /** Color space for the recording. Defaults to 'sRGB'. Note: 'displayP3' requires 'hevc' video codec. */
  colorSpace?: ColorSpace
  /** Minimum interval between frames, in seconds. Caps the frame rate (e.g. `1/30` for 30 fps). Defaults to uncapped. */
  minimumFrameInterval?: number
  /** Caps the output video to at most these dimensions (in pixels), preserving aspect ratio. */
  maxVideoDimensions?: Size
  /** Video codec for the recording. Defaults to 'h264'. */
  videoCodec?: VideoCodec
  /** Whether to draw the mouse cursor into the recording. Defaults to `true`. */
  shows_cursor?: boolean
  /** Whether to capture mouse input events into a JSON sidecar file. Defaults to `false`. */
  mouse_events?: boolean
  /** Whether to capture keyboard input events into a JSON sidecar file. Defaults to `false`. */
  keyboard_events?: boolean
  /** Output configuration for the mouse/keyboard input-event JSON sidecar files. */
  inputEventsOutput?: JSONOutputOptions
  /** Whether to also record the audio of the window's application. Defaults to `false`. */
  include_audio?: boolean
}

/**
 * Creates a recorder item for recording the initial crop of a window on a display. Output is stored in a RecordKit bundle.
 *
 * @group Recording Schemas
 */
export type WindowBasedCropSchema =
  | (WindowBasedCropSchemaBase & {
      output?: 'singleFile'
      filename?: string
    })
  | (WindowBasedCropSchemaBase & {
      output: 'segmented'
      filenamePrefix?: string
      segmentCallback?: (url: string) => void
    })

interface DesktopIndependentWindowSchemaBase {
  type: 'desktopIndependentWindow'
  window: Window | number // UInt32
  /** Color space for the recording. Defaults to 'sRGB'. Note: 'displayP3' requires 'hevc' video codec. */
  colorSpace?: ColorSpace
  /** Minimum interval between frames, in seconds. Caps the frame rate (e.g. `1/30` for 30 fps). Defaults to uncapped. */
  minimumFrameInterval?: number
  /** Caps the output video to at most these dimensions (in pixels), preserving aspect ratio. */
  maxVideoDimensions?: Size
  /** Video codec for the recording. Defaults to 'h264'. */
  videoCodec?: VideoCodec
  shows_cursor?: boolean
  mouse_events?: boolean
  keyboard_events?: boolean
  /** Output configuration for the mouse/keyboard input-event JSON sidecar files. */
  inputEventsOutput?: JSONOutputOptions
  /** Whether to also record the audio of the window's application. Defaults to `false`. */
  include_audio?: boolean
  /** What happens when child windows of the window stick out of its frame, see {@link ChildWindows}. Defaults to `'scaleWindowToFit'`. */
  childWindows?: ChildWindows
}

/**
 * Creates a recorder item that records a single window, following it across the desktop independently of
 * what is drawn on screen (the window can be moved or partially off-screen and is still captured in full).
 * Output is stored in a RecordKit bundle.
 *
 * @remarks Requires macOS 13.1 or later.
 * @group Recording Schemas
 */
export type DesktopIndependentWindowSchema =
  | (DesktopIndependentWindowSchemaBase & {
      output?: 'singleFile'
      filename?: string
    })
  | (DesktopIndependentWindowSchemaBase & {
      output: 'segmented'
      filenamePrefix?: string
      segmentCallback?: (url: string) => void
    })

/**
 * Creates a recorder item for an Apple device screen recording, using the provided deviceID. Output is stored in a RecordKit bundle.
 *
 * @deprecated Use {@link AppleDeviceSchema} instead.
 * @group Recording Schemas
 */
export interface AppleDeviceStaticOrientationSchema {
  type: 'appleDeviceStaticOrientation'
  filename?: string
  device: AppleDevice | string
}

/**
 * Creates a recorder item for an Apple device screen recording, using the provided deviceID. Output is stored in a RecordKit bundle.
 *
 * @group Recording Schemas
 */
export interface AppleDeviceSchema {
  type: 'appleDevice'
  filename?: string
  device: AppleDevice | string
}

/**
 * Video codec for screen recording.
 * - `h264`: H.264/AVC codec - most compatible, works on all devices.
 * - `hevc`: H.265/HEVC codec - smaller file sizes, requires newer devices for playback.
 *
 * @group Recording Schemas
 */
export type VideoCodec = 'h264' | 'hevc'

/**
 * Color space for screen recording.
 * - `sRGB`: Standard RGB color space, compatible with all modern displays.
 * - `displayP3`: Display P3 color space, used in high-end Apple displays for wide gamut colors.
 *
 * Note: Display P3 is only supported with HEVC codec. If Display P3 is requested with H.264,
 * it will automatically fall back to sRGB.
 *
 * @group Recording Schemas
 */
export type ColorSpace = 'sRGB' | 'displayP3'

/**
 * @group Recording Schemas
 */
export type SystemAudioMode = 'exclude' | 'include'

/**
 * What a desktop independent window recording does when child windows of the window, like menus, popovers and the
 * Writing Tools button, stick out of its frame.
 *
 * - `'scaleWindowToFit'`: records the window together with the child windows that stick out of it, as ScreenCaptureKit
 *   captures them. The recording keeps its size, so while a child window sticks out the window is scaled down to fit it
 *   in, with black bars along the edges.
 * - `'cropToWindowFrame'`: records only the window: the child windows are cut off at the window's edges, and the window
 *   keeps its size in the recording. The parts of child windows that lie within the window's frame are recorded. While
 *   something sticks out, the window is scaled back up from the smaller capture, so it is a little less sharp.
 *
 * @group Recording Schemas
 */
export type ChildWindows = 'scaleWindowToFit' | 'cropToWindowFrame'

/**
 * Enumeration specifying the backend to use for system audio recording.
 * 
 * - `screenCaptureKit`: Use ScreenCaptureKit for system audio recording.
 * - `coreAudio`: Use Core Audio process taps for system audio recording.
 * - `_beta_coreAudio`: Deprecated alias for `coreAudio` kept for backward compatibility.
 * 
 * @group Recording Schemas
 */
export type SystemAudioBackend = 'screenCaptureKit' | 'coreAudio' | '_beta_coreAudio'

/**
 * @group Recording Schemas
 */
export type AudioOutputOptionsType = 'singleFile' | 'segmented' | 'stream'

/**
 * @group Recording Schemas
 */
export type MicrophoneOutputOptionsType = 'singleFile' | 'segmented' | 'stream'

/**
 * Creates a recorder item for recording system audio. By default current process audio is excluded. Output is stored in a RecordKit bundle.
 *
 * When using `mode: 'exclude'`, all system audio is recorded except for excluded applications.
 * When using `mode: 'include'`, only audio from specified applications is recorded.
 *
 * @remarks The default `excludeOptions: ['currentProcess']` refers to the process hosting the
 * recorder — from Electron that is the bundled `recordkit-rpc` helper, which plays no audio. To
 * exclude your own app's audio, pass its process IDs via `excludedProcessIDs`.
 *
 * @group Recording Schemas
 */
export type SystemAudioSchema = {
  type: 'systemAudio'
  mode: 'exclude'
  backend?: SystemAudioBackend
  excludeOptions?: ('currentProcess')[]
  excludedProcessIDs?: number[] // Int32
  output?: 'singleFile'
  filename?: string
} | {
  type: 'systemAudio'
  mode: 'exclude'
  backend?: SystemAudioBackend
  excludeOptions?: ('currentProcess')[]
  excludedProcessIDs?: number[] // Int32
  output: 'segmented'
  filenamePrefix?: string
  segmentCallback?: (url: string) => void
} | {
  type: 'systemAudio'
  mode: 'exclude'
  backend?: SystemAudioBackend
  excludeOptions?: ('currentProcess')[]
  excludedProcessIDs?: number[] // Int32
  output: 'stream'
  /** Called with real-time audio buffer data compatible with Web Audio API. */
  streamCallback?: (audioBuffer: AudioStreamBuffer) => void
} | {
  type: 'systemAudio'
  mode: 'include'
  backend?: SystemAudioBackend
  includedApplicationIDs?: number[] // Int32
  output?: 'singleFile'
  filename?: string
} | {
  type: 'systemAudio'
  mode: 'include'
  backend?: SystemAudioBackend
  includedApplicationIDs?: number[] // Int32
  output: 'segmented'
  filenamePrefix?: string
  segmentCallback?: (url: string) => void
} | {
  type: 'systemAudio'
  mode: 'include'
  backend?: SystemAudioBackend
  includedApplicationIDs?: number[] // Int32
  output: 'stream'
  /** Called with real-time audio buffer data compatible with Web Audio API. */
  streamCallback?: (audioBuffer: AudioStreamBuffer) => void
}

/**
 * Creates a recorder item for recording the audio of a single application. Output is stored in a RecordKit bundle.
 * 
 * @group Recording Schemas
 */
export type ApplicationAudioSchema = {
  type: 'applicationAudio'
  applicationID: number // Int32
  backend?: SystemAudioBackend
  output?: 'singleFile'
  filename?: string
} | {
  type: 'applicationAudio'
  applicationID: number // Int32
  backend?: SystemAudioBackend
  output: 'segmented'
  filenamePrefix?: string
  segmentCallback?: (url: string) => void
} | {
  type: 'applicationAudio'
  applicationID: number // Int32
  backend?: SystemAudioBackend
  output: 'stream'
  /** Called with real-time audio buffer data compatible with Web Audio API. */
  streamCallback?: (audioBuffer: AudioStreamBuffer) => void
}

interface MicrophoneSchemaCommon {
  type: 'microphone'
  microphone: Microphone | string
  /** Echo cancellation applied to the microphone audio. Defaults to `'off'`. */
  echoCancellation?: EchoCancellation
}

/**
 * Creates a recorder item for an audio file, using the provided microphone. Output is stored in a RecordKit bundle.
 *
 * @group Recording Schemas
 */
export type MicrophoneSchema =
  | (MicrophoneSchemaCommon & {
      leftChannelOnly?: boolean
      audioDelay?: number
      output?: 'singleFile'
      filename?: string
    })
  | (MicrophoneSchemaCommon & {
      leftChannelOnly?: boolean
      audioDelay?: number
      output: 'segmented'
      filenamePrefix?: string
      segmentCallback?: (url: string) => void
    })
  | (MicrophoneSchemaCommon & {
      output: 'stream'
      /** Called with real-time audio buffer data compatible with Web Audio API */
      streamCallback?: (audioBuffer: AudioStreamBuffer) => void
    })

/**
 * Audio buffer compatible with Web Audio API
 * 
 * @group Recording
 */
export interface AudioStreamBuffer {
  /** Sample rate in Hz (e.g., 44100, 48000) */
  sampleRate: number
  /** Number of audio channels */
  numberOfChannels: number
  /** Number of frames per channel */
  numberOfFrames: number
  /** Non-interleaved Float32 audio data - one array per channel */
  channelData: Float32Array[]
}


/**
 * A condition detected during a recording that might need the user's attention.
 *
 * A signal reports something being off, {@link Recorder.onSignalsChanged} decides whether the
 * recording continues so your app can warn the user and let them fix it, or is aborted. A signal
 * stays in the list emitted on the `signals` event for as long as the condition holds.
 *
 * @group Recording
 */
export interface Signal {
  /** The kind of condition that was detected. */
  kind: SignalKind
  /** What the signal is about, omitted when it concerns the recording as a whole. */
  source?: SignalSource
}

/**
 * The kind of condition a {@link Signal} reports.
 *
 * @group Recording
 */
export type SignalKind =
  /**
   * The microphone in {@link Signal.source} is muted, so no microphone audio is recorded.
   *
   * Raised as soon as macOS reports the microphone's input as muted, or its input volume as zero,
   * and cleared when that changes. This might be what the user intended. Also reported while the
   * recording is paused. By default the recording continues.
   */
  | 'muted'
  /**
   * The microphone, camera or Apple device in {@link Signal.source} is gone, so nothing is recorded
   * from it.
   *
   * Raised immediately, also while paused. By default the recording aborts with the source's error:
   *
   * - **Microphone** (unplugged, or the MacBook lid closed): `microphoneUnavailable`. When the
   *   recording continues it records silence, and clears once a microphone with the same id is back.
   *   A USB microphone without a serial number has a port-specific id, so it must return to the same
   *   port.
   * - **Camera**: `cameraUnavailable`. When the recording continues the video freezes on the last
   *   frame.
   * - **Apple device**: `appleDeviceUnavailable`. When the recording continues nothing more is
   *   recorded from it, also after it reconnects.
   *
   * Cameras and Apple devices aren't picked up again, so their signal stays until the recording ends.
   */
  | 'disconnected'
  /**
   * The capture session of the microphone, camera or Apple device in {@link Signal.source} failed
   * while the source is still connected, so nothing more is recorded from it.
   *
   * Raised as soon as the session reports a runtime error, also while paused. The session isn't
   * restarted, so the signal stays until the recording ends. An unplugged source raises
   * `disconnected` instead. By default the recording aborts with `microphoneUnavailable`,
   * `cameraUnavailable` or `appleDeviceUnavailable`, with the session's error under
   * `underlyingError` in its user info.
   */
  | 'captureFailed'
  /**
   * The source delivered no audio for {@link RecorderSettings.noAudioDuration} of recording: only
   * digital silence, or no audio at all.
   *
   * Cleared as soon as audio arrives again; {@link Signal.source} names what delivers no audio. For
   * a microphone that is neither muted nor disconnected this means something is wrong and it might
   * not recover by itself. System and application audio deliver no audio whenever nothing is
   * playing, so whether that needs the user's attention depends on what your app records. By
   * default the recording continues.
   */
  | 'noAudio'
  /**
   * An application recorded by the system or application audio item in {@link Signal.source} was
   * quit, so it delivers no audio.
   *
   * Raised as soon as one of the item's included applications is no longer running, also while the
   * recording is paused. Cleared as soon as an application with the same bundle identifier runs
   * again, even before it plays audio. While it's raised `noAudio` isn't raised for the same source.
   * With the Core Audio backend the reopened application is recorded again and the time it was
   * closed is recorded as silence; the ScreenCaptureKit backend might not record it again. By
   * default the recording continues.
   */
  | 'applicationClosed'
  /**
   * The camera or Apple device in {@link Signal.source} delivered no video for
   * {@link RecorderSettings.noVideoDuration} of recording, while it's connected and its capture
   * hasn't failed.
   *
   * The video counterpart of `noAudio`, for example an iPhone whose screen turned off. Cleared as
   * soon as a frame arrives. Not raised while the source is `disconnected` or its capture failed
   * (`captureFailed`). By default the recording continues.
   */
  | 'noVideo'
  /**
   * Free space on the recording volume dropped below
   * {@link RecorderSettings.lowDiskSpaceThreshold}. By default the recording continues, but keeps
   * eating into the space that is left. Reported whether or not the recording is paused.
   */
  | 'lowDiskSpace'
  /**
   * Free space on the recording volume dropped below {@link RecorderSettings.insufficientDiskSpaceThreshold},
   * too little to keep recording safely.
   *
   * Only raised while recording, a paused recording writes nothing and gives the user a chance to
   * free up space. Cleared as soon as there is enough space again. By default the recording is
   * aborted with an `insufficientDiskSpace` error, when it continues the disk might run full and
   * the recording might fail or be corrupted.
   */
  | 'insufficientDiskSpace'

/**
 * What {@link Recorder.onSignalsChanged} decides to do with the recording.
 *
 * @group Recording
 */
export type SignalAction = 'continue' | 'abort'

/**
 * The part of the recording a {@link Signal} originated from.
 *
 * - `microphone`: the microphone with the given `id`.
 * - `camera`: the camera with the given `id`.
 * - `appleDevice`: the iPhone or iPad with the given `id`, recorded by an `appleDevice` item.
 * - `systemAudio`: the system or application audio recorded by the schema item at `itemIndex` in
 *   the `items` the recorder was created with, including the audio of a display or window
 *   recording. With a single system audio item there is no need to look at the index.
 *
 * @group Recording
 */
export type SignalSource =
  | { type: 'microphone'; id: string; }
  | { type: 'camera'; id: string; }
  | { type: 'appleDevice'; id: string; }
  | { type: 'systemAudio'; itemIndex: number; }

/**
 * @group Recording
 */
export type AbortReason =
  | { reason: 'userStopped'; result: RecordingResult; }
  | { reason: 'interrupted'; result: RecordingResult; error: RecordKitError | NSErrorPayload; }
  | { reason: 'failed'; result: RecordingResult; error: RecordKitError | NSErrorPayload; }

/**
 * @group Recording
 */
export interface RecordingResult {
  url: string
  info: BundleInfo
}

/**
 * Errors produced by RecordKit include user-friendly messages suitable for display in your UI.
 *
 * See the [Logging and Error Handling guide](https://recordkit.dev/guides/logging-and-errors#error-handling) for more information.
 */
export interface RecordKitError {
  name: "RecordKitError"
  /** Error code, used for grouping related errors. See {@link RecordKitErrorCode} for the full list of codes. */
  code: RecordKitErrorCode
  /** Error code number. See {@link RECORDKIT_ERROR_CODE_NUMBERS}. */
  codeNumber: number
  /** Message describing the problem and possible recovery options, intended to be shown directly to the end-user. */
  message: string
  /** Detailed technical description of this error, used in debugging */
  debugDescription: string
}

/**
 * An error produced outside RecordKit's own error domain — a raw `NSError` surfaced over the bridge.
 *
 * Distinguished from {@link RecordKitError} by its `name` discriminator. See the
 * [Logging and Error Handling guide](https://recordkit.dev/guides/logging-and-errors#error-handling).
 *
 * @group Recording
 */
export interface NSErrorPayload {
  name: "NSError"
  /** The `NSError` domain (e.g. `"NSOSStatusErrorDomain"`). */
  errorDomain: string
  /** The `NSError` code within {@link NSErrorPayload.errorDomain}. */
  errorCode: number
  /** Localized, user-facing description of the error. */
  message: string
  /** Detailed technical description of this error, used in debugging. */
  debugDescription: string
}

/**
 * An error raised by the RPC bridge itself rather than by a RecordKit recording — for example
 * calling a method on a recorder that was already cancelled, requesting a feature that needs a
 * newer macOS version, or referencing a window or camera that cannot be found.
 *
 * Distinguished from {@link RecordKitError} and {@link NSErrorPayload} by its `name` discriminator.
 *
 * @group Recording
 */
export interface RPCErrorPayload {
  name: "RPCError"
  /** Message describing the problem, intended to be shown directly to the end-user. */
  message: string
  /** The same message as {@link RPCErrorPayload.message}, kept under its legacy field name. */
  userMessage: string
  /** Detailed technical description of this error, used in debugging. */
  debugDescription: string
}

/**
 * Describes a recording bundle's contents (the parsed `recordkit.json`). Mirrors the Swift
 * `RKBundleInfo`; the per-event sidecar types live in `RecordingMetadata.ts`.
 *
 * @group Recording
 */
export interface BundleInfo {
  version: 1,
  /** Total duration of the recording, in seconds. */
  duration: number,
  files: {
    type: 'screen' | 'webcam' | 'audio' | 'mouse' | 'systemAudio' | 'appleDevice' | 'topWindow'
    filename: string
    /** Filenames of related sidecar files for this asset (e.g. input-event JSON), relative to the bundle. */
    related?: string[]
    /** Logical size of the recorded area, in points (e.g. `2560x1440` for a Retina 5K display). */
    recordingSize?: { width: number, height: number }
    /** Dimensions of the output video, in pixels. */
    videoDimensions?: { width: number, height: number }
  }[]
}
