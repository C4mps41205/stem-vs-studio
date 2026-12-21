// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SeparationView from "./SeparationView.vue";

const routerReplace = vi.fn();
const listProjectsMock = vi.fn();
const createUploadTicketMock = vi.fn();
const transferAudioFileMock = vi.fn();
const completeAudioUploadMock = vi.fn();
const createProjectMock = vi.fn();
const createSeparationJobMock = vi.fn();
const pollSeparationJobMock = vi.fn();
const findResumableSeparationJobMock = vi.fn();

vi.mock("vue-router", () => ({
  useRouter: () => ({ replace: routerReplace }),
}));

vi.mock("../services/projects", () => ({
  listProjects: (...args: unknown[]) => listProjectsMock(...args),
}));

vi.mock("../services/separation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/separation")>();
  return {
    ...actual,
    createUploadTicket: (...args: unknown[]) => createUploadTicketMock(...args),
    transferAudioFile: (...args: unknown[]) => transferAudioFileMock(...args),
    completeAudioUpload: (...args: unknown[]) => completeAudioUploadMock(...args),
    createProject: (...args: unknown[]) => createProjectMock(...args),
    createSeparationJob: (...args: unknown[]) => createSeparationJobMock(...args),
    pollSeparationJob: (...args: unknown[]) => pollSeparationJobMock(...args),
    findResumableSeparationJob: (...args: unknown[]) => findResumableSeparationJobMock(...args),
  };
});

function audioFile(name = "mix.wav", type = "audio/wav", size = 2048): File {
  return new File([new Uint8Array(size)], name, { type, lastModified: 1 });
}

async function selectAudioFile(wrapper: ReturnType<typeof mount>, file: File) {
  const input = wrapper.get('input[type="file"]');
  Object.defineProperty(input.element, "files", {
    value: [file],
    configurable: true,
  });
  await input.trigger("change");
  await flushPromises();
}

function mountView() {
  return mount(SeparationView, {
    global: {
      stubs: {
        teleport: true,
      },
    },
  });
}

describe("SeparationView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listProjectsMock.mockResolvedValue([]);
    createUploadTicketMock.mockResolvedValue({
      fileId: "file-1",
      uploadUrl: "https://storage.example/upload",
      method: "PUT",
      headers: { "content-type": "audio/wav" },
    });
    transferAudioFileMock.mockResolvedValue(undefined);
    completeAudioUploadMock.mockResolvedValue(undefined);
    createProjectMock.mockResolvedValue({ id: "project-1" });
    createSeparationJobMock.mockResolvedValue({
      id: "job-1",
      projectId: "project-1",
      type: "separate",
      status: "queued",
      model: "htdemucs_6s",
      errorMessage: null,
      stems: [],
    });
    pollSeparationJobMock.mockResolvedValue({
      id: "job-1",
      projectId: "project-1",
      type: "separate",
      status: "succeeded",
      model: "htdemucs_6s",
      errorMessage: null,
      stems: [],
    });
    findResumableSeparationJobMock.mockResolvedValue(null);
    routerReplace.mockResolvedValue(undefined);
  });

  it("shows step 1 initially and enables Continue only with a valid file and project name", async () => {
    const wrapper = mountView();
    await flushPromises();

    const stepSource = wrapper.get('[data-testid="step-source"]');
    const stepModel = wrapper.get('[data-testid="step-model"]');
    const stepSeparate = wrapper.get('[data-testid="step-separate"]');
    expect(stepSource.attributes("aria-current")).toBe("step");
    expect(stepModel.attributes("aria-current")).toBeUndefined();
    expect(stepSeparate.attributes("aria-current")).toBeUndefined();

    const continueButton = wrapper.get('[data-testid="continue-to-model"]');
    expect((continueButton.element as HTMLButtonElement).disabled).toBe(true);

    await selectAudioFile(wrapper, audioFile());
    const nameInput = wrapper.get("#project-name");
    expect((nameInput.element as HTMLInputElement).value).toBe("mix");
    expect((continueButton.element as HTMLButtonElement).disabled).toBe(false);

    await nameInput.setValue("   ");
    expect(
      (wrapper.get('[data-testid="continue-to-model"]').element as HTMLButtonElement).disabled
    ).toBe(true);

    await nameInput.setValue("My Project");
    await wrapper.get('[data-testid="continue-to-model"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="step-model"]').attributes("aria-current")).toBe("step");
    expect(wrapper.get('[data-testid="step-source"]').attributes("aria-label")).toContain(
      "completed"
    );
  });

  it("renders grouped model cards with icons/badges and updates details on selection", async () => {
    const wrapper = mountView();
    await flushPromises();
    await selectAudioFile(wrapper, audioFile());
    await wrapper.get('[data-testid="continue-to-model"]').trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("3 models");
    expect(wrapper.text()).toContain("8 models");
    expect(wrapper.text()).toContain("4 models");
    expect(wrapper.find('[data-testid="model-card-as_mdxnet_voc_ft"]').exists()).toBe(true);

    const defaultCard = wrapper.get('[data-testid="model-card-htdemucs"]');
    expect(defaultCard.attributes("aria-checked")).toBe("false");
    expect(defaultCard.find(".fa-wave-square").exists()).toBe(true);
    expect(defaultCard.text()).toContain("Default");
    expect(defaultCard.text()).toContain("4 stems");

    const noBadgeCard = wrapper.get('[data-testid="model-card-2stems"]');
    expect(noBadgeCard.text()).not.toContain("Default");
    expect(noBadgeCard.find(".fa-microphone-lines").exists()).toBe(true);

    const sixStemCard = wrapper.get('[data-testid="model-card-htdemucs_6s"]');
    await sixStemCard.trigger("click");
    await flushPromises();

    expect(sixStemCard.attributes("aria-checked")).toBe("true");
    expect(defaultCard.attributes("aria-checked")).toBe("false");
    expect(sixStemCard.find(".fa-guitar").exists()).toBe(true);
    expect(sixStemCard.find(".fa-check").exists()).toBe(true);

    const details = wrapper.get('[data-testid="model-details"]');
    expect(details.text()).toContain("Demucs · 6 stems");
    expect(details.text()).toContain("Guitar");
    expect(details.text()).toContain("Piano");
    expect(details.text()).toContain("6 individual tracks");
    expect(details.text()).toContain("Demucs");

    // Badge appears only on configured cards.
    const badgeLabels = wrapper
      .findAll('[data-testid^="model-card-"]')
      .filter((card) =>
        ["Default", "Fine-tuned", "6 stems", "Extra", "Quantized"].some((badge) =>
          card.text().includes(badge)
        )
      );
    expect(badgeLabels.map((card) => card.attributes("data-testid"))).toEqual(
      expect.arrayContaining([
        "model-card-htdemucs",
        "model-card-htdemucs_ft",
        "model-card-htdemucs_6s",
        "model-card-mdx_extra",
        "model-card-mdx_q",
        "model-card-mdx_extra_q",
      ])
    );
    expect(wrapper.get('[data-testid="model-card-mdx"]').text()).not.toContain("Quantized");
  });

  it("reviews and submits the selected model, then navigates to the workspace on success", async () => {
    const wrapper = mountView();
    await flushPromises();
    await selectAudioFile(wrapper, audioFile("song.wav"));
    await wrapper.get("#project-name").setValue("Song Project");
    await wrapper.get('[data-testid="continue-to-model"]').trigger("click");
    await wrapper.get('[data-testid="model-card-htdemucs_6s"]').trigger("click");
    await wrapper.get('[data-testid="review-separation"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="step-separate"]').attributes("aria-current")).toBe("step");
    expect(wrapper.text()).toContain("song.wav");
    expect(wrapper.text()).toContain("Song Project");
    expect(wrapper.text()).toContain("Demucs · 6 stems");
    expect(wrapper.text()).toContain("Guitar");

    await wrapper.get("#separation-form").trigger("submit");
    await flushPromises();

    expect(createUploadTicketMock).toHaveBeenCalledTimes(1);
    expect(transferAudioFileMock).toHaveBeenCalledTimes(1);
    expect(completeAudioUploadMock).toHaveBeenCalledWith("file-1", expect.any(AbortSignal));
    expect(createProjectMock).toHaveBeenCalledWith(
      "Song Project",
      "file-1",
      expect.any(AbortSignal)
    );
    expect(createSeparationJobMock).toHaveBeenCalledWith(
      "project-1",
      "htdemucs_6s",
      expect.any(AbortSignal)
    );
    expect(pollSeparationJobMock).toHaveBeenCalled();
    expect(routerReplace).toHaveBeenCalledWith({
      name: "project",
      params: { projectId: "project-1" },
      query: { jobId: "job-1" },
    });
  });

  it("shows upload/job errors on step 3 and allows retry after failure", async () => {
    createUploadTicketMock.mockRejectedValueOnce(new Error("Upload ticket failed"));
    const wrapper = mountView();
    await flushPromises();
    await selectAudioFile(wrapper, audioFile());
    await wrapper.get('[data-testid="continue-to-model"]').trigger("click");
    await wrapper.get('[data-testid="review-separation"]').trigger("click");
    await flushPromises();

    await wrapper.get("#separation-form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="step-separate"]').attributes("aria-current")).toBe("step");
    expect(wrapper.get('[role="alert"]').text()).toContain("Upload ticket failed");
    const submit = wrapper.get('[data-testid="start-separation"]');
    expect(submit.text()).toContain("Retry this step");

    // Back navigation is allowed when not busy.
    await wrapper.get('button[aria-label^="Step 2: Model"]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="step-model"]').attributes("aria-current")).toBe("step");
    expect(wrapper.get('[data-testid="step-source"]').attributes("aria-label")).toContain(
      "completed"
    );
  });

  it("marks Step 2 completed only after Step 3 has been visited", async () => {
    const wrapper = mountView();
    await flushPromises();
    await selectAudioFile(wrapper, audioFile());
    await wrapper.get("#project-name").setValue("Song Project");

    // Step 1 is valid but Step 3 has not been visited yet.
    expect(wrapper.get('[data-testid="step-source"]').attributes("aria-label")).toContain(
      "completed"
    );
    expect(wrapper.get('[data-testid="step-model"]').attributes("aria-label")).not.toContain(
      "completed"
    );
    expect(wrapper.get('[data-testid="step-model"]').find(".fa-check").exists()).toBe(false);

    await wrapper.get('[data-testid="continue-to-model"]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="step-model"]').attributes("aria-current")).toBe("step");
    expect(wrapper.get('[data-testid="step-model"]').attributes("aria-label")).not.toContain(
      "completed"
    );

    await wrapper.get('[data-testid="review-separation"]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[data-testid="step-separate"]').attributes("aria-current")).toBe("step");
    expect(wrapper.get('[data-testid="step-model"]').attributes("aria-label")).toContain(
      "completed"
    );
    expect(wrapper.get('[data-testid="step-model"]').find(".fa-check").exists()).toBe(true);
  });

  it("blocks invalid file selection on step 1", async () => {
    const wrapper = mountView();
    await flushPromises();
    await selectAudioFile(wrapper, audioFile("notes.txt", "text/plain", 100));

    expect(wrapper.get('[role="alert"]').text()).toContain("WAV, MP3");
    expect(
      (wrapper.get('[data-testid="continue-to-model"]').element as HTMLButtonElement).disabled
    ).toBe(true);
    expect(wrapper.get('[data-testid="step-source"]').attributes("aria-current")).toBe("step");
  });
});
