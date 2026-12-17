// 効果音（WebAudio で合成。音声ファイルは使わない）。少し大げさに鳴らす。
window.Sound = (() => {
  let ac = null;
  function ctx() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ac = new AC();
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  function tone(freq, dur, type = 'square', vol = 0.12, slideTo = null, delay = 0) {
    const a = ctx(); if (!a) return;
    const t = a.currentTime + delay;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol = 0.08, freq = 1200, delay = 0) {
    const a = ctx(); if (!a) return;
    const t = a.currentTime + delay;
    const len = Math.max(1, Math.floor(a.sampleRate * dur));
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.5;
    const g = a.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
  }
  return {
    unlock: ctx,
    step() { noise(0.05, 0.05, 700 + Math.random() * 700); },
    bump() { tone(200, 0.14, 'sine', 0.25, 70); noise(0.08, 0.1, 400); },
    crumb() { tone(2400 + Math.random() * 600, 0.04, 'triangle', 0.03); },
    tick(last) { tone(last ? 1500 : 1100, 0.06, 'square', 0.07); },
    start() { tone(660, 0.1, 'square', 0.1); tone(990, 0.22, 'square', 0.1, null, 0.11); },
    whoosh() { noise(0.35, 0.12, 500); tone(300, 0.3, 'sine', 0.06, 900); },
    found() {
      noise(0.2, 0.2, 3000);
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'square', 0.13, null, 0.05 + i * 0.08));
      tone(1568, 0.7, 'triangle', 0.14, 2093, 0.4);
    },
    escape() {
      tone(392, 0.18, 'square', 0.11, null, 0);
      tone(330, 0.18, 'square', 0.11, null, 0.16);
      tone(523, 0.6, 'square', 0.12, 1046, 0.34);
      noise(0.4, 0.08, 2000, 0.34);
    },
    win() {
      const m = [523, 523, 523, 659, 784, 659, 784, 1047];
      m.forEach((f, i) => tone(f, i === m.length - 1 ? 0.9 : 0.16, 'square', 0.12, null, i * 0.13));
      m.forEach((f, i) => tone(f / 2, 0.16, 'triangle', 0.08, null, i * 0.13));
    },
  };
})();
