import { describe, expect, it, vi } from "vitest";
import { createSynchronizedPlayback, type PlaybackAudioElement } from "./audio-playback";

function audioElement(): PlaybackAudioElement {
  return {
    currentTime: 0,
    duration: 120,
    readyState: 4,
    volume: 1,
    muted: false,
    play: vi.fn(async () => undefined),
    pause: vi.fn(),
  };
}

describe("synchronized audio playback", () => {
  it("starts, pauses, and seeks every available track together", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const vocals = audioElement();
    player.configure(["source", "vocals"]);
    player.setAudioElement("source", source);
    player.setAudioElement("vocals", vocals);
    player.setTrackAvailable("source", true);
    player.setTrackAvailable("vocals", true);
    player.setDuration("source", 120);

    await expect(player.play()).resolves.toBe(true);
    expect(source.play).toHaveBeenCalledOnce();
    expect(vocals.play).toHaveBeenCalledOnce();
    expect(player.isPlaying.value).toBe(true);

    player.seek(35.5);
    expect(player.currentTime.value).toBe(35.5);
    expect(source.currentTime).toBe(35.5);
    expect(vocals.currentTime).toBe(35.5);

    player.pause();
    expect(source.pause).toHaveBeenCalled();
    expect(vocals.pause).toHaveBeenCalled();
    expect(player.isPlaying.value).toBe(false);
  });

  it("only aligns when the audio element actually changes", () => {
    const player = createSynchronizedPlayback();
    player.configure(["source"]);
    player.setTrackAvailable("source", true);

    function trackedElement() {
      const element = audioElement();
      let writes = 0;
      let value = 0;
      Object.defineProperty(element, "currentTime", {
        configurable: true,
        get: () => value,
        set: (next: number) => {
          writes += 1;
          value = next;
        },
      });
      return { element, writes: () => writes };
    }

    const first = trackedElement();
    player.setAudioElement("source", first.element);
    expect(first.writes()).toBe(1);

    player.setAudioElement("source", first.element);
    expect(first.writes()).toBe(1);

    const second = trackedElement();
    player.setAudioElement("source", second.element);
    expect(second.writes()).toBe(1);

    player.setAudioElement("source", null);
    player.setAudioElement("source", second.element);
    expect(second.writes()).toBe(2);
  });

  it("keeps per-track mute, solo, and volume controls in sync with media elements", () => {
    const player = createSynchronizedPlayback();
    const vocals = audioElement();
    const drums = audioElement();
    player.configure(["vocals", "drums"]);
    player.setAudioElement("vocals", vocals);
    player.setAudioElement("drums", drums);
    player.setTrackAvailable("vocals", true);
    player.setTrackAvailable("drums", true);

    player.setVolume("vocals", 0.35);
    player.toggleMute("drums");
    player.toggleSolo("vocals");
    expect(vocals.volume).toBe(0.35);
    expect(vocals.muted).toBe(false);
    expect(drums.muted).toBe(true);

    player.toggleMute("drums");
    expect(drums.muted).toBe(true);
    player.toggleSolo("vocals");
    expect(drums.muted).toBe(false);
    player.setVolume("drums", 2);
    expect(drums.volume).toBe(1);
  });

  it("tracks the shared playhead without re-seeking tracks during playback", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const vocals = audioElement();
    player.configure(["source", "vocals"]);
    player.setAudioElement("source", source);
    player.setAudioElement("vocals", vocals);
    player.setTrackAvailable("source", true);
    player.setTrackAvailable("vocals", true);
    player.setDuration("source", 120);
    await player.play();

    source.currentTime = 10;
    vocals.currentTime = 2.5;
    player.updateFromTrack("source", source.currentTime);
    expect(player.currentTime.value).toBe(10);
    expect(vocals.currentTime).toBe(2.5);
  });

  it("does not seek tracks when metadata arrives during playback", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const vocals = audioElement();
    player.configure(["source", "vocals"]);
    player.setAudioElement("source", source);
    player.setAudioElement("vocals", vocals);
    player.setTrackAvailable("source", true);
    player.setTrackAvailable("vocals", true);
    await player.play();

    source.currentTime = 8;
    vocals.currentTime = 7.5;
    player.updateFromTrack("source", source.currentTime);
    player.setDuration("vocals", 120);

    expect(vocals.currentTime).toBe(7.5);
    expect(player.currentTime.value).toBe(8);
  });

  it("pauses before aligning a track that becomes available during playback", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const vocals = audioElement();
    player.configure(["source", "vocals"]);
    player.setAudioElement("source", source);
    player.setAudioElement("vocals", vocals);
    player.setTrackAvailable("source", true);
    await player.play();
    source.currentTime = 12;

    player.setTrackAvailable("vocals", true);

    expect(player.isPlaying.value).toBe(false);
    expect(player.currentTime.value).toBe(12);
    expect(vocals.currentTime).toBe(12);
    expect(player.error.value).toMatch(/paused to keep the stems aligned/i);
  });

  it("pauses all tracks and exposes a playback error when one track cannot start", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const other = audioElement();
    other.play = vi.fn(async () => {
      throw new Error("media decode failed");
    });
    player.configure(["source", "other"]);
    player.setAudioElement("source", source);
    player.setAudioElement("other", other);
    player.setTrackAvailable("source", true);
    player.setTrackAvailable("other", true);

    await expect(player.play()).resolves.toBe(false);
    expect(source.pause).toHaveBeenCalled();
    expect(other.pause).toHaveBeenCalled();
    expect(player.isPlaying.value).toBe(false);
    expect(player.error.value).toMatch(/could not start/i);
  });

  it("attempts playback while a track is still buffering instead of blocking it", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const vocals = audioElement();
    vocals.readyState = 2;
    player.configure(["source", "vocals"]);
    player.setAudioElement("source", source);
    player.setAudioElement("vocals", vocals);
    player.setTrackAvailable("source", true);
    player.setTrackAvailable("vocals", true);

    await expect(player.play()).resolves.toBe(true);
    expect(source.play).toHaveBeenCalledOnce();
    expect(vocals.play).toHaveBeenCalledOnce();
  });

  it("stops synchronized playback if a track becomes unavailable", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const bass = audioElement();
    player.configure(["source", "bass"]);
    player.setAudioElement("source", source);
    player.setAudioElement("bass", bass);
    player.setTrackAvailable("source", true);
    player.setTrackAvailable("bass", true);
    await player.play();

    player.setTrackAvailable("bass", false);

    expect(player.isPlaying.value).toBe(false);
    expect(source.pause).toHaveBeenCalled();
    expect(player.error.value).toMatch(/keep the stems aligned/i);
  });

  it("adds a recorded track to the synchronized transport", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    player.configure(["source"]);
    player.setAudioElement("source", source);
    player.setTrackAvailable("source", true);
    player.setDuration("source", 120);

    player.addTrack("recorded-1");
    expect(player.controls.value.map((control) => control.id)).toEqual(["source", "recorded-1"]);
    expect(player.getControl("recorded-1")).toMatchObject({ available: false, volume: 0.8 });

    // Adding twice keeps a single control.
    player.addTrack("recorded-1");
    expect(player.controls.value).toHaveLength(2);

    const take = audioElement();
    player.setAudioElement("recorded-1", take);
    player.setTrackAvailable("recorded-1", true);
    await expect(player.play()).resolves.toBe(true);
    expect(take.play).toHaveBeenCalledOnce();
  });

  it("removes a recorded track and pauses playback", async () => {
    const player = createSynchronizedPlayback();
    const source = audioElement();
    const take = audioElement();
    player.configure(["source", "recorded-1"]);
    player.setAudioElement("source", source);
    player.setAudioElement("recorded-1", take);
    player.setTrackAvailable("source", true);
    player.setTrackAvailable("recorded-1", true);
    player.setDuration("source", 120);
    await player.play();

    player.removeTrack("recorded-1");

    expect(player.controls.value.map((control) => control.id)).toEqual(["source"]);
    expect(player.isPlaying.value).toBe(false);
  });
});
