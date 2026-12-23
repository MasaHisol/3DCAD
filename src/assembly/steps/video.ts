// Video export of the assembly-steps animation: MP4 / WebM through WebCodecs
// (VideoEncoder) with mp4-muxer / webm-muxer (MIT, pinned), falling back to
// MediaRecorder for WebM where WebCodecs is missing. Frames are produced one
// by one (deterministic timestamps), so slow rendering does not drop frames.

export type VideoFormat = "mp4" | "webm";

export interface FrameSource {
  width: number;
  height: number;
  count: number;
  fps: number;
  /** draw frame i into the canvas */
  draw: (i: number, canvas: HTMLCanvasElement) => Promise<void>;
  progress?: (i: number) => void;
}

const MP4_CODECS: [string, "avc" | "vp9" | "av1"][] = [["avc1.42001f", "avc"], ["avc1.4d0028", "avc"], ["vp09.00.10.08", "vp9"], ["av01.0.04M.08", "av1"]];
const WEBM_CODECS: [string, string][] = [["vp09.00.10.08", "V_VP9"], ["vp8", "V_VP8"], ["av01.0.04M.08", "V_AV1"]];

async function pick<T>(list: [string, T][], width: number, height: number): Promise<[string, T] | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const c of list) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec: c[0], width, height, bitrate: 4e6 });
      if (r.supported) return c;
    } catch {
      /* next */
    }
  }
  return null;
}

/** Codec names usable for each format here (for the UI). */
export async function videoSupport(width = 640, height = 480): Promise<Record<VideoFormat, string | null>> {
  const m = await pick(MP4_CODECS, width, height), w = await pick(WEBM_CODECS, width, height);
  const rec = typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("video/webm");
  return { mp4: m ? m[0] : null, webm: w ? w[0] : rec ? "MediaRecorder" : null };
}

export async function encodeVideo(fmt: VideoFormat, src: FrameSource): Promise<Blob> {
  const width = src.width & ~1, height = src.height & ~1;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const codec = fmt === "mp4" ? await pick(MP4_CODECS, width, height) : await pick(WEBM_CODECS, width, height);
  if (!codec) {
    if (fmt === "webm" && typeof MediaRecorder !== "undefined") return recordWebm(src, canvas);
    throw new Error(fmt === "mp4" ? "この環境では MP4 の書き出し (WebCodecs) が使えません。WebM か GIF を選んでください" : "この環境では動画を書き出せません");
  }
  let addChunk: (c: EncodedVideoChunk, m?: EncodedVideoChunkMetadata) => void;
  let finish: () => Blob;
  if (fmt === "mp4") {
    const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
    const target = new ArrayBufferTarget();
    const mux = new Muxer({ target, video: { codec: codec[1] as "avc" | "vp9" | "av1", width, height, frameRate: src.fps }, fastStart: "in-memory", firstTimestampBehavior: "offset" });
    addChunk = (c, m) => mux.addVideoChunk(c, m);
    finish = () => {
      mux.finalize();
      return new Blob([target.buffer], { type: "video/mp4" });
    };
  } else {
    const { Muxer, ArrayBufferTarget } = await import("webm-muxer");
    const target = new ArrayBufferTarget();
    const mux = new Muxer({ target, video: { codec: codec[1] as string, width, height, frameRate: src.fps }, firstTimestampBehavior: "offset" });
    addChunk = (c, m) => mux.addVideoChunk(c, m);
    finish = () => {
      mux.finalize();
      return new Blob([target.buffer], { type: "video/webm" });
    };
  }
  let failure: Error | null = null;
  const enc = new VideoEncoder({ output: (c, m) => addChunk(c, m), error: (e) => (failure = e as Error) });
  enc.configure({ codec: codec[0], width, height, bitrate: 4e6, framerate: src.fps });
  for (let i = 0; i < src.count; i++) {
    if (failure) throw failure;
    await src.draw(i, canvas);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / src.fps), duration: Math.round(1e6 / src.fps) });
    enc.encode(frame, { keyFrame: i % (src.fps * 2) === 0 });
    frame.close();
    while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
    src.progress?.(i);
  }
  await enc.flush();
  enc.close();
  if (failure) throw failure;
  return finish();
}

/** MediaRecorder fallback: real-time capture with requestFrame per frame. */
async function recordWebm(src: FrameSource, canvas: HTMLCanvasElement): Promise<Blob> {
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
  const rec = new MediaRecorder(stream, { mimeType: "video/webm" });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const done = new Promise<void>((r) => (rec.onstop = () => r()));
  rec.start();
  for (let i = 0; i < src.count; i++) {
    const t0 = performance.now();
    await src.draw(i, canvas);
    track.requestFrame?.();
    src.progress?.(i);
    const wait = 1000 / src.fps - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  rec.stop();
  await done;
  return new Blob(parts, { type: "video/webm" });
}
