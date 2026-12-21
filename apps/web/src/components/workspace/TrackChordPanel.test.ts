// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import TrackChordPanel from "./TrackChordPanel.vue";
import type { TrackChordState } from "../../composables/useTrackChords";
import type { WorkspaceTrack } from "../../services/workspace";

const track: WorkspaceTrack = {
  id: "stem-guitar",
  trackId: null,
  startOffsetMs: 0,
  fileId: "file-guitar",
  name: "Guitar",
  kind: "stem",
  stemKind: "guitar",
  mediaUrl: "https://storage.example/guitar.wav",
  mediaState: "ready",
  mediaError: null,
  waveform: null,
  waveformState: "unavailable",
  waveformError: null,
  downloadError: null,
};

const readyState: TrackChordState = {
  status: "ready",
  segments: [
    { startMs: 0, endMs: 1000, label: "C", confidence: 0.9 },
    { startMs: 1000, endMs: 2000, label: "G", confidence: 0.8 },
  ],
  error: "",
  notice: "",
  confidence: 0.85,
};

function mountPanel(state: TrackChordState = readyState, currentTime = 0.2, trackOverride = track) {
  return mount(TrackChordPanel, {
    props: { track: trackOverride, state, currentTime },
  });
}

describe("track chord panel", () => {
  it("highlights the chord at the playhead", async () => {
    const wrapper = mountPanel(readyState, 1.2);
    expect(wrapper.get('[aria-current="true"]').text()).toContain("G");

    await wrapper.setProps({ currentTime: 0.2 });
    expect(wrapper.get('[aria-current="true"]').text()).toContain("C");
  });

  it("renders loading, error and empty states accessibly", () => {
    const loading = mountPanel({
      status: "busy",
      segments: [],
      error: "",
      notice: "",
      confidence: 0,
    });
    expect(loading.find('[aria-busy="true"]').exists()).toBe(true);
    expect(loading.text()).toContain("Detecting chords");

    const error = mountPanel({
      status: "error",
      segments: [],
      error: "Could not analyze.",
      notice: "",
      confidence: 0,
    });
    expect(error.get('[role="alert"]').text()).toContain("Could not analyze.");

    const empty = mountPanel({
      status: "ready",
      segments: [],
      error: "",
      notice: "No chords detected in this track.",
      confidence: 0,
    });
    expect(empty.get('[role="status"]').text()).toContain("No chords detected");
  });

  it("shows the guitar diagram only for a guitar track", () => {
    const wrapper = mountPanel(readyState, 0.2);
    expect(wrapper.find('svg[aria-label="C guitar chord"]').exists()).toBe(true);
    expect(wrapper.find('svg[aria-label="C piano chord"]').exists()).toBe(false);
  });

  it("shows the piano diagram only for a piano track", () => {
    const wrapper = mountPanel(readyState, 0.2, {
      ...track,
      id: "stem-piano",
      name: "Piano",
      stemKind: "piano",
    });
    expect(wrapper.find('svg[aria-label="C piano chord"]').exists()).toBe(true);
    expect(wrapper.find('svg[aria-label="C guitar chord"]').exists()).toBe(false);
  });

  it("shows both diagrams for a mixed source track", () => {
    const wrapper = mountPanel(readyState, 0.2, {
      ...track,
      id: "source-1",
      name: "Original mix",
      kind: "source",
      stemKind: null,
    });
    expect(wrapper.find('svg[aria-label="C guitar chord"]').exists()).toBe(true);
    expect(wrapper.find('svg[aria-label="C piano chord"]').exists()).toBe(true);
  });

  it("warns about mixed-instrument tracks", () => {
    const wrapper = mountPanel(readyState, 0.2, {
      ...track,
      id: "source-1",
      name: "Original mix",
      kind: "source",
      stemKind: null,
    });
    expect(wrapper.text()).toContain("Multiple instruments are mixed");
  });

  it("emits close and re-analyze actions", async () => {
    const wrapper = mountPanel();
    const buttons = wrapper.findAll("button");
    await buttons.find((button) => button.text().includes("Re-analyze"))!.trigger("click");
    await buttons.find((button) => button.text().includes("Close"))!.trigger("click");
    expect(wrapper.emitted("reanalyze")).toHaveLength(1);
    expect(wrapper.emitted("close")).toHaveLength(1);
  });
});
