export class RaidAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: GainNode | null = null;
  private sfx: GainNode | null = null;
  private masterLevel = 0.45;
  private musicLevel = 0.55;
  private sfxLevel = 0.8;
  muted = false;
  private nextAt = 0;
  private stepIndex = 0;
  private started = false;

  unlock() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.ctx) {
      this.ctx = new AC({ latencyHint: "interactive" });
      this.master = this.ctx.createGain();
      this.music = this.ctx.createGain();
      this.sfx = this.ctx.createGain();
      this.music.connect(this.master);
      this.sfx.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.applyGains(true);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    this.started = true;
  }

  resume() {
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
  }

  setLevels(master: number, music: number, sfx: number) {
    this.masterLevel = master * master * 0.9;
    this.musicLevel = music * music;
    this.sfxLevel = sfx * sfx;
    this.applyGains(false);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.applyGains(false);
  }

  tick() {
    const ctx = this.ctx;
    const music = this.music;
    if (!ctx || !music || !this.started || this.muted) return;
    const look = ctx.currentTime + 0.25;
    if (this.nextAt === 0) this.nextAt = ctx.currentTime + 0.05;
    const motif = [0, 3, 7, 5, 3, 10, 7, 5];
    while (this.nextAt < look) {
      const semi = motif[this.stepIndex % motif.length] ?? 0;
      const freq = 392 * 2 ** (semi / 12);
      this.tone(music, freq, 0.18, "sine", 0.045, this.nextAt);
      if (this.stepIndex % 2 === 0) {
        const bassSemi = motif[(this.stepIndex / 2) % motif.length] ?? 0;
        this.tone(music, 98 * 2 ** (bassSemi / 12), 0.28, "triangle", 0.05, this.nextAt);
      }
      this.nextAt += 0.42;
      this.stepIndex += 1;
    }
  }

  drop() {
    this.tone(this.sfx, 520, 0.12, "triangle", 0.08);
    this.tone(this.sfx, 240, 0.16, "sine", 0.05);
  }

  splash(hit: boolean) {
    this.noise(hit ? 0.18 : 0.1, hit ? 0.22 : 0.08, hit ? 900 : 500);
    if (hit) {
      this.tone(this.sfx, 660, 0.09, "sine", 0.06);
      this.tone(this.sfx, 880, 0.12, "sine", 0.04);
    }
  }

  shot() {
    this.tone(this.sfx, 180, 0.07, "square", 0.03);
    this.noise(0.05, 0.06, 1400);
  }

  hurt() {
    this.tone(this.sfx, 110, 0.28, "sawtooth", 0.06);
    this.noise(0.22, 0.16, 220);
  }

  over() {
    this.tone(this.sfx, 311, 0.2, "triangle", 0.07);
    this.tone(this.sfx, 196, 0.4, "sine", 0.06);
  }

  private applyGains(immediate: boolean) {
    if (!this.ctx || !this.master || !this.music || !this.sfx) return;
    const t = this.ctx.currentTime;
    const master = this.muted ? 0 : this.masterLevel;
    const set = (node: GainNode, value: number) => {
      if (immediate) node.gain.setValueAtTime(value, t);
      else node.gain.setTargetAtTime(value, t, 0.03);
    };
    set(this.master, master);
    set(this.music, this.musicLevel);
    set(this.sfx, this.sfxLevel);
  }

  private tone(
    bus: GainNode | null,
    freq: number,
    dur: number,
    type: OscillatorType,
    gain: number,
    at?: number,
  ) {
    const ctx = this.ctx;
    if (!ctx || !bus) return;
    const t = at ?? ctx.currentTime;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(amp);
    amp.connect(bus);
    osc.start(t);
    osc.stop(t + dur + 0.03);
    osc.onended = () => {
      osc.disconnect();
      amp.disconnect();
    };
  }

  private noise(dur: number, gain: number, freq: number) {
    const ctx = this.ctx;
    const bus = this.sfx;
    if (!ctx || !bus) return;
    const length = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = 0.7;
    const amp = ctx.createGain();
    const t = ctx.currentTime;
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(bus);
    src.start(t);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      amp.disconnect();
    };
  }
}
