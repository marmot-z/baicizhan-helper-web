import { afterEach, expect, it, vi } from 'vitest';
import { LessonAudioPlayer } from './lessonAudioPlayer';

class FakeAudio {
  static clips: FakeAudio[] = [];
  src: string;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  pause = vi.fn();
  play = vi.fn(() => Promise.resolve());
  constructor(src: string) {
    this.src = src;
    FakeAudio.clips.push(this);
  }
}
function setup() {
  FakeAudio.clips = [];
  vi.stubGlobal('Audio', FakeAudio);
  const error = vi.fn();
  return { player: new LessonAudioPlayer(error), error };
}
afterEach(() => vi.unstubAllGlobals());

it('plays UK, US and sentence once in order and skips absent clips', () => {
  const { player } = setup();
  player.playSequence(['uk.mp3', '', 'us.mp3', 'sentence.mp3']);
  expect(FakeAudio.clips.map((clip) => clip.src)).toEqual(['uk.mp3']);
  FakeAudio.clips[0].onended?.();
  FakeAudio.clips[1].onended?.();
  FakeAudio.clips[2].onended?.();
  expect(FakeAudio.clips.map((clip) => clip.src)).toEqual(['uk.mp3', 'us.mp3', 'sentence.mp3']);
  expect(FakeAudio.clips.every((clip) => clip.play.mock.calls.length === 1)).toBe(true);
});

it('manual replay interrupts the sequence and plays only the selected clip', () => {
  const { player } = setup();
  player.playSequence(['uk.mp3', 'us.mp3', 'sentence.mp3']);
  const first = FakeAudio.clips[0];
  const staleEnded = first.onended;
  player.play('sentence.mp3');
  staleEnded?.();
  FakeAudio.clips[1].onended?.();
  expect(first.pause).toHaveBeenCalledOnce();
  expect(FakeAudio.clips).toHaveLength(2);
  expect(FakeAudio.clips[1].src).toBe('sentence.mp3');
});

it('stops on exit and ignores late callbacks', () => {
  const { player } = setup();
  player.playSequence(['uk.mp3', 'us.mp3']);
  const ended = FakeAudio.clips[0].onended;
  player.stop();
  ended?.();
  expect(FakeAudio.clips).toHaveLength(1);
});

it('continues past unavailable audio without replaying failed clips', () => {
  const { player, error } = setup();
  player.playSequence(['uk.mp3', 'us.mp3']);
  FakeAudio.clips[0].onerror?.();
  expect(error).toHaveBeenCalledOnce();
  expect(FakeAudio.clips[1].src).toBe('us.mp3');
});
