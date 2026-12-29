/** Encodes mono samples between -1 and 1 as a 16-bit WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const header = new DataView(new ArrayBuffer(44))
  const writeText = (offset: number, text: string) =>
    [...text].forEach((char, i) =>
      header.setUint8(offset + i, char.charCodeAt(0))
    )
  writeText(0, "RIFF")
  header.setUint32(4, 36 + samples.length * 2, true)
  writeText(8, "WAVEfmt ")
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true) // PCM
  header.setUint16(22, 1, true) // One channel
  header.setUint32(24, sampleRate, true)
  header.setUint32(28, sampleRate * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  writeText(36, "data")
  header.setUint32(40, samples.length * 2, true)

  const data = new DataView(new ArrayBuffer(samples.length * 2))
  samples.forEach((sample, i) =>
    data.setInt16(i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true)
  )
  return new Blob([header, data], { type: "audio/wav" })
}
