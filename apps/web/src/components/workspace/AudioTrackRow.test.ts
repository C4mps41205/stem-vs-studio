// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import AudioTrackRow from "./AudioTrackRow.vue";
import type { WorkspaceTrack } from "../../services/workspace";

const vocalsTrack: WorkspaceTrack = {
  id: "stem-vocals",
  trackId: null,
  startOffsetMs: 0,
  fileId: "file-vocals",
  name: "Vocals",
  kind: "stem",
  stemKind: "vocals",
  mediaUrl: "https://storage.example/vocals.wav",
  mediaState: "ready",
  mediaError: null,
  waveform: null,
  waveformState: "unavailable",
  waveformError: null,
  downloadError: null,
};

function mountTrack(track = vocalsTrack) {
  return mount(AudioTrackRow, {
    props: {
      track,
      selected: false,
      muted: false,
      solo: false,
      volume: 0.8,
      downloadBusy: false,
    },
  });
}

describe("audio track row", () => {
  it("emits mute, solo, volume, and download actions from accessible controls", async () => {
    const wrapper = mountTrack();
    await wrapper.get('button[aria-label="Mute Vocals"]').trigger("click");
    await wrapper.get('button[aria-label="Solo Vocals"]').trigger("click");
    await wrapper.get('input[aria-label="Volume for Vocals"]').setValue("35");
    await wrapper.get('button[aria-label="Download Vocals stem"]').trigger("click");

    expect(wrapper.emitted("mute")).toHaveLength(1);
    expect(wrapper.emitted("solo")).toHaveLength(1);
    expect(wrapper.emitted("volume")).toEqual([[0.35]]);
    expect(wrapper.emitted("download")).toHaveLength(1);
  });

  it("shows unavailable media and offers a reload action without hiding the track", async () => {
    const track = { ...vocalsTrack, mediaState: "unavailable" as const, mediaUrl: null };
    const wrapper = mountTrack(track);
    expect(wrapper.text()).toContain("Audio unavailable");
    wrapper.get('button[aria-label="Download Vocals stem"]');

    const reloadButton = wrapper
      .findAll("button")
      .find((button) => button.text() === "Reload audio");
    expect(reloadButton).toBeDefined();
    await reloadButton!.trigger("click");
    expect(wrapper.emitted("retry")).toHaveLength(1);
  });

  it("reports playback errors and exposes the selected state accessibly", async () => {
    const wrapper = mount(AudioTrackRow, {
      props: {
        track: { ...vocalsTrack, mediaState: "error", mediaError: "Decoder failed." },
        selected: true,
        muted: false,
        solo: false,
        volume: 0.8,
        downloadBusy: false,
      },
    });

    expect(wrapper.get('[role="alert"]').text()).toContain("Decoder failed.");
    expect(wrapper.get('button[aria-pressed="true"]').text()).toContain("Vocals");
    await wrapper.get("audio").trigger("error");
    expect(wrapper.emitted("media-error")).toHaveLength(1);
  });

  it("preloads audio before synchronized playback starts", () => {
    const wrapper = mountTrack();
    expect(wrapper.get("audio").attributes("preload")).toBe("auto");
  });

  it("offers View chords for eligible tracks once media is ready", async () => {
    const wrapper = mountTrack({
      ...vocalsTrack,
      id: "stem-guitar",
      name: "Guitar",
      stemKind: "guitar",
    });
    const button = wrapper.get('button[aria-label="View chords for Guitar"]');
    expect(button.attributes("disabled")).toBeUndefined();
    await button.trigger("click");
    await wrapper.get('button[aria-label="Chords for Guitar"]').trigger("click");
    expect(wrapper.emitted("view-chords")).toHaveLength(2);
  });

  it("disables View chords until track media is ready", () => {
    const wrapper = mountTrack({
      ...vocalsTrack,
      id: "stem-piano",
      name: "Piano",
      stemKind: "piano",
      mediaState: "loading",
    });
    expect(
      wrapper.get('button[aria-label="View chords for Piano"]').attributes("disabled")
    ).toBeDefined();
    expect(
      wrapper.get('button[aria-label="Chords for Piano"]').attributes("disabled")
    ).toBeDefined();
  });

  it("does not offer View chords for vocals, drums, bass or metronome", () => {
    for (const [stemKind, name] of [
      ["vocals", "Vocals"],
      ["drums", "Drums"],
      ["bass", "Bass"],
    ] as const) {
      const wrapper = mountTrack({ ...vocalsTrack, stemKind, name });
      expect(wrapper.find(`button[aria-label="View chords for ${name}"]`).exists()).toBe(false);
      expect(wrapper.find(`button[aria-label="Chords for ${name}"]`).exists()).toBe(false);
    }

    const metronome = mountTrack({
      ...vocalsTrack,
      id: "metronome",
      name: "Metronome",
      kind: "metronome",
      stemKind: null,
      mediaUrl: null,
    });
    expect(metronome.find('button[aria-label="View chords for Metronome"]').exists()).toBe(false);
  });
});
