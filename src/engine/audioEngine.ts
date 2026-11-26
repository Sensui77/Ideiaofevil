import { clamp } from './math';

const BHOP_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51]; // C5 pentatonic ascending

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;

  private slideGain: GainNode | null = null;
  private slideFilter: BiquadFilterNode | null = null;

  private muted = false;
  private unlocked = false;

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Create 2-second white/pinkish noise buffer for wind, slide scrape, dashes
      const sampleRate = ctx.sampleRate;
      const len = sampleRate * 2;
      const buf = ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = clamp((b0 + b1 + b2 + white * 0.18) * 1.4, -1, 1);
      }
      this.noiseBuffer = buf;

      // Continuous wind rush loop
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 320;
      windFilter.Q.value = 0.9;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Continuous slide carve loop
      const slideSrc = ctx.createBufferSource();
      slideSrc.buffer = buf;
      slideSrc.loop = true;
      const slideFilter = ctx.createBiquadFilter();
      slideFilter.type = 'bandpass';
      slideFilter.frequency.value = 900;
      slideFilter.Q.value = 2.4;
      const slideGain = ctx.createGain();
      slideGain.gain.value = 0;
      slideSrc.connect(slideFilter);
      slideFilter.connect(slideGain);
      slideGain.connect(master);
      slideSrc.start();
      this.slideFilter = slideFilter;
      this.slideGain = slideGain;

      this.unlocked = true;
    } catch {
      // Audio unavailable in headless environments; fail silently
    }
  }

  public toggleMute(): void {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.03);
    }
  }

  public updateContinuous(speed: number, isSliding: boolean, isWallRiding: boolean, isDiving: boolean): void {
    if (!this.ctx || !this.windGain || !this.windFilter || !this.slideGain || !this.slideFilter) return;
    const now = this.ctx.currentTime;

    // Velocity wind bed ramps smoothly above 13 m/s
    const speedNorm = clamp((speed - 12) / 48, 0, 1);
    const targetWindGain = (speedNorm * speedNorm * 0.24) + (isDiving ? 0.14 : 0);
    const targetWindFreq = 260 + speedNorm * 1350 + (isDiving ? 520 : 0);
    this.windGain.gain.setTargetAtTime(targetWindGain, now, 0.06);
    this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.06);

    // Slide or wall-ride friction texture
    const scrapeActive = isSliding || isWallRiding;
    const scrapeNorm = clamp(speed / 45, 0, 1);
    const targetSlideGain = scrapeActive ? (0.04 + scrapeNorm * 0.2) : 0;
    const targetSlideFreq = isWallRiding ? (650 + scrapeNorm * 700) : (780 + scrapeNorm * 1650);
    this.slideGain.gain.setTargetAtTime(targetSlideGain, now, 0.035);
    this.slideFilter.frequency.setTargetAtTime(targetSlideFreq, now, 0.04);
  }

  public playJump(bhopStreak: number, isPerfectBhop: boolean, isDoubleJump: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Crisp percussive jump pop
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isDoubleJump ? 'triangle' : 'sine';
    const baseFreq = isDoubleJump ? 290 : 190;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 2.15, now + 0.09);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);

    // Subtle rising harmonic chime on clean bhop streak (diegetic rhythm reward!)
    if (isPerfectBhop && bhopStreak > 0) {
      const idx = Math.min(bhopStreak - 1, BHOP_SCALE.length - 1);
      const chime = this.ctx.createOscillator();
      const cGain = this.ctx.createGain();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(BHOP_SCALE[idx], now);
      cGain.gain.setValueAtTime(0.095, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      chime.connect(cGain);
      cGain.connect(this.masterGain);
      chime.start(now);
      chime.stop(now + 0.17);
    }
  }

  public playLand(impactSpeed: number): void {
    if (!this.ctx || !this.masterGain) return;
    const intensity = clamp((impactSpeed - 3.5) / 26, 0.08, 1);
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115 + intensity * 35, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.085);
    gain.gain.setValueAtTime(0.08 + intensity * 0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playSlideBurst(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(600, now);
    filter.frequency.exponentialRampToValueAtTime(2100, now + 0.12);
    filter.Q.value = 1.6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.16);
  }

  public playDiveStart(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.16);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playSlamConvert(speed: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Punchy bass transfer thump
    const bass = this.ctx.createOscillator();
    const bGain = this.ctx.createGain();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(160, now);
    bass.frequency.exponentialRampToValueAtTime(48, now + 0.16);
    bGain.gain.setValueAtTime(0.32, now);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    bass.connect(bGain);
    bGain.connect(this.masterGain);
    bass.start(now);
    bass.stop(now + 0.19);

    // Bright harmonic energy surge proportional to resulting velocity
    const ratio = clamp(speed / 55, 0.3, 1.2);
    const tone = this.ctx.createOscillator();
    const tGain = this.ctx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(320 * ratio + 220, now);
    tone.frequency.exponentialRampToValueAtTime(640 * ratio + 360, now + 0.22);
    tGain.gain.setValueAtTime(0.15, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    tone.connect(tGain);
    tGain.connect(this.masterGain);
    tone.start(now);
    tone.stop(now + 0.25);
  }

  public playSuperBounce(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.18);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  public playWallKick(chain: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitchBoost = Math.pow(1.08, Math.min(chain, 8));

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220 * pitchBoost, now);
    osc.frequency.exponentialRampToValueAtTime(480 * pitchBoost, now + 0.08);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playDash(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Air burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(450, now + 0.18);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.28, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.2);

    // Crisp synth snap
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(210, now + 0.11);
    oGain.gain.setValueAtTime(0.14, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playBouncePad(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(720, now + 0.22);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.27);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
