/**
 * Waveform similarity overlap-add (WSOLA) for mono speech. Advance the input
 * clock at the requested tempo, but copy each grain at the original sample
 * rate. Align adjacent waveforms before fading between them.
 */
export function stretchSpeech(
  samples: Float32Array,
  sampleRate: number,
  rate: number
): Float32Array {
  if (rate === 1 || samples.length < 2) return samples;
  const output = new Float32Array(Math.round(samples.length / rate));
  // A segment can finish with less than one frame of PCM. Scale the window
  // down for that tail so slowing it down never pads the output with silence.
  const size = Math.min(samples.length, output.length);
  const hop = Math.max(
    1,
    Math.min(Math.round(sampleRate * 0.02), Math.floor(size / 3))
  );
  const overlap = Math.min(hop, Math.max(1, Math.round(sampleRate * 0.012)));
  const radius = Math.min(hop, Math.round(sampleRate * 0.008));
  const step = Math.max(1, Math.floor(sampleRate / 8000));
  const frame = Math.min(hop + overlap, size);
  output.set(samples.subarray(0, frame));

  for (let dest = hop; dest < output.length; dest += hop) {
    const count = Math.min(frame, output.length - dest);
    const blend = Math.min(overlap, count);
    const expected = Math.round(dest * rate);
    const limit = samples.length - count;
    // Anchor the end to the original PCM so successive packets join cleanly.
    let best = limit;
    if (dest + count < output.length) {
      const start = Math.max(0, expected - radius);
      const end = Math.min(limit, expected + radius);
      let bestScore = -Infinity;
      for (let src = start; src <= end; src++) {
        let product = 0;
        let energy = 0;
        for (let i = 0; i < blend; i += step) {
          const a = output[dest + i]!;
          const b = samples[src + i]!;
          product += a * b;
          energy += a * a + b * b;
        }
        const score = product / (energy + 1e-9);
        if (score > bestScore) {
          bestScore = score;
          best = src;
        }
      }
    }
    for (let i = 0; i < blend; i++) {
      const mix = (i + 1) / blend;
      output[dest + i] =
        output[dest + i]! * (1 - mix) + samples[best + i]! * mix;
    }
    output.set(samples.subarray(best + blend, best + count), dest + blend);
  }
  return output;
}
