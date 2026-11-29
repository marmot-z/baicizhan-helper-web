/** Owns the current clip and cancels the remaining sequence on a manual replay. */
export class LessonAudioPlayer {
  private audio: HTMLAudioElement | null = null;
  private generation = 0;
  private readonly onError: (message: string) => void;

  constructor(onError: (message: string) => void) {
    this.onError = onError;
  }

  play(url: string): void {
    this.playSequence([url]);
  }

  playSequence(urls: string[]): void {
    this.stop();
    const generation = this.generation;
    const clips = urls.filter(Boolean);
    const playNext = (index: number) => {
      const url = clips[index];
      if (generation !== this.generation || !url) return;
      const audio = new Audio(url);
      this.audio = audio;
      let settled = false;
      const finish = (failed: boolean, blocked = false) => {
        if (settled || generation !== this.generation) return;
        settled = true;
        audio.onended = null;
        audio.onerror = null;
        if (failed) this.onError(blocked ? '浏览器未允许自动播放，请点击对应喇叭收听。' : '音频暂时无法播放，请点击对应喇叭重试。');
        if (!blocked) playNext(index + 1);
      };
      audio.onended = () => finish(false);
      audio.onerror = () => finish(true);
      void audio.play().catch((error: unknown) => finish(true, error instanceof DOMException && error.name === 'NotAllowedError'));
    };
    playNext(0);
  }

  stop(): void {
    this.generation++;
    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.pause();
      this.audio.src = '';
      this.audio = null;
    }
  }
}
