/** The camera during a call. Pictures are only taken when asked for. */
export class Camera {
  /** Shows the live picture. Put it on the page: some phones freeze it otherwise. */
  readonly video = document.createElement("video")

  private constructor(private readonly stream: MediaStream) {
    this.video.muted = true
    this.video.playsInline = true
    this.video.srcObject = stream
    void this.video.play().catch(() => {})
  }

  static async open(deviceId?: string): Promise<Camera> {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        ...(deviceId && { deviceId: { exact: deviceId } }),
      },
    })
    return new Camera(stream)
  }

  /** The camera after this one, or undefined when there is only one. */
  async getNextId(): Promise<string | undefined> {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const ids = devices
      .filter(({ kind }) => kind === "videoinput")
      .map(({ deviceId }) => deviceId)
    const next =
      ids[(ids.indexOf(this.settings.deviceId ?? "") + 1) % ids.length]
    return next === this.settings.deviceId ? undefined : next
  }

  /** People expect to see themselves as in a mirror, but not what a phone's back camera sees. */
  get mirrored(): boolean {
    return this.settings.facingMode !== "environment"
  }

  /** Takes a picture as a data URL, or returns null while the camera is still starting. */
  capture(maxSize: number): string | null {
    const { videoWidth: width, videoHeight: height } = this.video
    if (!width || !height) return null
    const scale = Math.min(1, maxSize / Math.max(width, height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    canvas
      .getContext("2d")
      ?.drawImage(this.video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/jpeg", 0.8)
  }

  /** Runs when the camera is unplugged or its permission is taken away. */
  onLost(listener: () => void): void {
    this.stream.getVideoTracks()[0]?.addEventListener("ended", listener)
  }

  close(): void {
    for (const track of this.stream.getTracks()) track.stop()
    this.video.srcObject = null
  }

  private get settings(): MediaTrackSettings {
    return this.stream.getVideoTracks()[0]?.getSettings() ?? {}
  }
}
