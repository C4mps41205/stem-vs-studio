// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import PlaybackTransport from "./PlaybackTransport.vue";

describe("playback transport", () => {
  it("emits play, pause, and seek actions and reports playback errors", async () => {
    const wrapper = mount(PlaybackTransport, {
      props: {
        isPlaying: false,
        currentTime: 10,
        duration: 120,
        error: "A track could not be loaded.",
        canPlay: true,
      },
    });

    await wrapper.get('button[aria-label="Play playback"]').trigger("click");
    await wrapper.get('input[aria-label="Seek through the song"]').setValue("42");
    expect(wrapper.emitted("play")).toHaveLength(1);
    expect(wrapper.emitted("seek")).toEqual([[42]]);
    expect(wrapper.get('[role="alert"]').text()).toContain("could not be loaded");

    await wrapper.setProps({ isPlaying: true });
    await wrapper.get('button[aria-label="Pause playback"]').trigger("click");
    expect(wrapper.emitted("pause")).toHaveLength(1);
  });

  it("disables seeking until audio duration is known", () => {
    const wrapper = mount(PlaybackTransport, {
      props: { isPlaying: false, currentTime: 0, duration: 0, error: "", canPlay: false },
    });

    expect(
      wrapper.get('input[aria-label="Seek through the song"]').attributes("disabled")
    ).toBeDefined();
  });

  it("only enables key re-detection when source audio is available", async () => {
    const wrapper = mount(PlaybackTransport, {
      props: {
        isPlaying: false,
        currentTime: 0,
        duration: 120,
        error: "",
        canPlay: true,
      },
    });

    expect(
      wrapper.get('button[aria-label="Detect key again"]').attributes("disabled")
    ).toBeDefined();
    await wrapper.setProps({ canRedetectKey: true });
    await wrapper.get('button[aria-label="Detect key again"]').trigger("click");
    expect(wrapper.emitted("redetect-key")).toHaveLength(1);
  });

  it("emits pitch changes and a reset from the key controls", async () => {
    const wrapper = mount(PlaybackTransport, {
      props: {
        isPlaying: false,
        currentTime: 0,
        duration: 120,
        error: "",
        canPlay: true,
        keyLabel: "D (+2)",
      },
    });

    await wrapper.get('button[aria-label="Lower pitch"]').trigger("click");
    await wrapper.get('button[aria-label="Raise pitch"]').trigger("click");
    await wrapper.get('button[aria-label="Reset pitch to D (+2)"]').trigger("click");

    expect(wrapper.emitted("pitch")).toEqual([[-1], [1]]);
    expect(wrapper.emitted("reset-pitch")).toHaveLength(1);
    expect(wrapper.get('button[aria-label="Reset pitch to D (+2)"]').text()).toBe("D (+2)");
    expect(wrapper.get('[aria-live="polite"]').text()).toBe("D (+2)");
  });

  it("disables the pitch buttons at the octave limits", async () => {
    const wrapper = mount(PlaybackTransport, {
      props: {
        isPlaying: false,
        currentTime: 0,
        duration: 120,
        error: "",
        canPlay: true,
        pitchOffset: -12,
      },
    });

    expect(wrapper.get('button[aria-label="Lower pitch"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('button[aria-label="Raise pitch"]').attributes("disabled")).toBeUndefined();

    await wrapper.setProps({ pitchOffset: 12 });
    expect(wrapper.get('button[aria-label="Raise pitch"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('button[aria-label="Lower pitch"]').attributes("disabled")).toBeUndefined();
  });
});
