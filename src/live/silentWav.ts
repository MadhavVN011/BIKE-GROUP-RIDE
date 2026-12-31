/** One second of silence as a WAV file: 8 kHz, 16 bits, mono. */
export function silentWav() {
  const rate = 8000;
  const bytes = rate * 2;
  const wav = new DataView(new ArrayBuffer(44 + bytes));
  const writeText = (at: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) wav.setUint8(at + index, text.charCodeAt(index));
  };
  writeText(0, 'RIFF');
  wav.setUint32(4, 36 + bytes, true);
  writeText(8, 'WAVEfmt ');
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, rate, true);
  wav.setUint32(28, bytes, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  writeText(36, 'data');
  wav.setUint32(40, bytes, true);
  return new Uint8Array(wav.buffer);
}
