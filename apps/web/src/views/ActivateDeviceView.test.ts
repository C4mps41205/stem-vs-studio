// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
}));

vi.mock("../services/auth", () => ({
  approveDeviceAuthorization: mocks.approve,
}));

import ActivateDeviceView from "./ActivateDeviceView.vue";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.approve.mockResolvedValue({ status: "approved" });
});

describe("activate device view", () => {
  it("approves the code entered by the user", async () => {
    const wrapper = mount(ActivateDeviceView);
    await wrapper.get("input").setValue("ABCD-EFGH");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.approve).toHaveBeenCalledWith("ABCD-EFGH", "approve");
    expect(wrapper.text()).toContain("Device approved");
  });

  it("can deny a device request", async () => {
    mocks.approve.mockResolvedValueOnce({ status: "denied" });
    const wrapper = mount(ActivateDeviceView);
    await wrapper.get("input").setValue("ABCD-EFGH");
    const deny = wrapper.findAll("button").find((button) => button.text() === "Deny");
    await deny!.trigger("click");
    await flushPromises();

    expect(mocks.approve).toHaveBeenCalledWith("ABCD-EFGH", "deny");
    expect(wrapper.text()).toContain("Device denied");
  });
});
