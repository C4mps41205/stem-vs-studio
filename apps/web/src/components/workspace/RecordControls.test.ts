// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import RecordControls from "./RecordControls.vue";
import type { RecordingState } from "../../services/recording-session";

const devices = [
  { deviceId: "mic-1", label: "USB Mic" },
  { deviceId: "mic-2", label: "Built-in Mic" },
];

function mountControls(state: RecordingState, deviceId = "") {
  return mount(RecordControls, {
    props: { devices, deviceId, state, beatsPerBar: 4 },
  });
}

function buttonByText(wrapper: ReturnType<typeof mountControls>, text: string) {
  return wrapper.findAll("button").find((button) => button.text().includes(text));
}

describe("record controls", () => {
  it("starts a recording from the idle state", async () => {
    const wrapper = mountControls({ phase: "idle" });

    const record = buttonByText(wrapper, "Record track");
    expect(record).toBeDefined();
    await record!.trigger("click");

    expect(wrapper.emitted("start")).toHaveLength(1);
    expect(buttonByText(wrapper, "Cancel")).toBeUndefined();
  });

  it("shows the count-in and cancels", async () => {
    const wrapper = mountControls({ phase: "countin", beat: 2 });

    expect(wrapper.text()).toContain("Count-in 2/4");
    expect(buttonByText(wrapper, "Record track")).toBeUndefined();
    await buttonByText(wrapper, "Cancel")!.trigger("click");

    expect(wrapper.emitted("cancel")).toHaveLength(1);
  });

  it("shows the level meter and stops while recording", async () => {
    const wrapper = mountControls({
      phase: "recording",
      level: { rms: 0.25, peak: 0.5, clipping: false },
      startOffsetMs: 0,
    });

    expect(wrapper.text()).toContain("Recording…");
    expect(wrapper.html()).toContain("width: 50%");
    expect(wrapper.find(".animate-pulse").classes()).toContain("motion-reduce:animate-none");
    await buttonByText(wrapper, "Stop")!.trigger("click");

    expect(wrapper.emitted("stop")).toHaveLength(1);
  });

  it("announces errors assertively", () => {
    const wrapper = mountControls({ phase: "error", message: "Microphone permission was denied." });

    const alert = wrapper.find("[role='alert']");
    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain("Microphone permission was denied.");
    expect(alert.attributes("aria-live")).toBe("assertive");
  });

  it("hides actions while the take is being saved", () => {
    const wrapper = mountControls({ phase: "uploading" });

    expect(wrapper.text()).toContain("Saving take…");
    expect(buttonByText(wrapper, "Record track")).toBeUndefined();
    expect(buttonByText(wrapper, "Cancel")).toBeUndefined();
    expect(buttonByText(wrapper, "Stop")).toBeUndefined();
  });

  it("emits the chosen input device", async () => {
    const wrapper = mountControls({ phase: "idle" });

    await wrapper.find("select").setValue("mic-1");

    expect(wrapper.emitted("update:deviceId")).toEqual([["mic-1"]]);
  });
});
