// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deleteAccount: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("../services/auth", () => ({
  authState: { user: { id: "user-1", email: "user@example.com" } },
  deleteAccount: mocks.deleteAccount,
}));

vi.mock("vue-router", () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));

import AccountView from "./AccountView.vue";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteAccount.mockResolvedValue(undefined);
});

describe("account view", () => {
  it("requires confirmation before deleting the account", async () => {
    const wrapper = mount(AccountView);
    await wrapper.get('input[type="email"]').setValue("user@example.com");
    await wrapper.get('input[type="password"]').setValue("Password123!");
    await wrapper.get("form").trigger("submit");

    expect(mocks.deleteAccount).not.toHaveBeenCalled();

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.deleteAccount).toHaveBeenCalledWith({
      email: "user@example.com",
      password: "Password123!",
    });
    expect(mocks.replace).toHaveBeenCalledWith({ name: "login" });
  });

  it("shows a failure without navigating away", async () => {
    mocks.deleteAccount.mockRejectedValueOnce(new Error("Invalid password."));
    const wrapper = mount(AccountView);
    await wrapper.get('input[type="password"]').setValue("wrong");
    await wrapper.get('input[type="checkbox"]').setValue(true);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[role="alert"]').text()).toContain("Invalid password.");
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
