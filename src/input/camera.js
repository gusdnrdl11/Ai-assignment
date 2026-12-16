export class Camera {
  constructor(video, onDisconnect) {
    this.video = video;
    this.onDisconnect = onDisconnect;
    this.stream = null;
    this.disposed = false;
    this.ended = () => { if (this.stream && !this.disposed) this.onDisconnect(); };
    this.changed = async () => {
      if (!this.stream || this.disposed) return;
      const currentStream = this.stream;
      const track = currentStream.getVideoTracks()[0];
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (this.stream !== currentStream || this.disposed) return;
      if (track.readyState === 'ended' || (devices.length && !devices.some(device => device.deviceId === track.getSettings().deviceId))) this.ended();
    };
    navigator.mediaDevices?.addEventListener('devicechange', this.changed);
  }

  async connect() {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) throw new Error('카메라를 사용하려면 HTTPS 또는 localhost로 접속해 주세요.');
    this.stop();
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
    if (this.disposed) { stream.getTracks().forEach(track => track.stop()); return; }
    this.stream = stream;
    this.video.srcObject = stream;
    for (const track of stream.getVideoTracks()) track.addEventListener('ended', this.ended);
    try {
      await this.video.play();
      if (!this.video.videoWidth) await new Promise((resolve, reject) => {
        const loaded = () => { cleanup(); resolve(); };
        const abort = () => { cleanup(); reject(new DOMException('Camera stopped', 'AbortError')); };
        const timeout = setTimeout(() => { cleanup(); reject(new Error('Camera frame unavailable')); }, 8000);
        const cleanup = () => { clearTimeout(timeout); this.video.removeEventListener('loadedmetadata', loaded); this.metadataAbort = null; };
        this.metadataAbort = abort;
        this.video.addEventListener('loadedmetadata', loaded, { once: true });
      });
    } catch (error) {
      if (this.stream === stream) this.stop();
      throw error;
    }
    return stream;
  }

  stop() {
    this.metadataAbort?.();
    if (this.stream) {
      for (const track of this.stream.getTracks()) { track.removeEventListener('ended', this.ended); track.stop(); }
      this.stream = null;
    }
    this.video.srcObject = null;
  }

  dispose() {
    this.disposed = true;
    this.stop();
    navigator.mediaDevices?.removeEventListener('devicechange', this.changed);
  }
}
