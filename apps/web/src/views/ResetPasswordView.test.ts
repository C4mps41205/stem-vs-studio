// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resetPassword: vi.fn() }));

vi.mock("../services/auth", () => ({ resetPassword: mocks.resetPassword }));

import ResetPasswordView from "./ResetPasswordView.vue";

async function mountView(token?: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/reset-password", name: "reset-password", component: ResetPasswordView },
      { path: "/login", name: "login", component: { template: "<div />" } },
      { path: "/forgot-password", name: "forgot-password", component: { template: "<div />" } },
    ],
  });
  await router.push({ name: "reset-password", query: token ? { token } : {} });
  await router.isReady();
  const wrapper = mount(ResetPasswordView, { global: { plugins: [router] } });
  return { router, wrapper };
}

async function fillPasswords(
  wrapper: Awaited<ReturnType<typeof mountView>>["wrapper"],
  password: string,
  confirmation: string
) {
  await wrapper.get("#new-password").setValue(password);
  await wrapper.get("#confirm-new-password").setValue(confirmation);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("reset password view", () => {
  it("explains a missing token instead of rendering the form", async () => {
    const { wrapper } = await mountView();

    expect(wrapper.get('[role="alert"]').text()).toContain("missing its token");
    expect(wrapper.find("form").exists()).toBe(false);
  });

  it("blocks submission when the passwords differ", async () => {
    const { wrapper } = await mountView("reset-token");

    await fillPasswords(wrapper, "Password123!", "Password123?");
    expect(wrapper.text()).toContain("do not match yet");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.resetPassword).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain("do not match");
  });

  it("saves the new password and returns to sign in", async () => {
    mocks.resetPassword.mockResolvedValue(undefined);
    const { router, wrapper } = await mountView("reset-token");

    await fillPasswords(wrapper, "Password123!", "Password123!");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.resetPassword).toHaveBeenCalledWith("reset-token", "Password123!");
    expect(router.currentRoute.value.name).toBe("login");
    expect(router.currentRoute.value.query.reset).toBe("1");
  });

  it("shows the API failure and stays on the page", async () => {
    mocks.resetPassword.mockRejectedValue(new Error("Reset token is invalid or expired."));
    const { router, wrapper } = await mountView("reset-token");

    await fillPasswords(wrapper, "Password123!", "Password123!");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[role="alert"]').text()).toContain("invalid or expired");
    expect(router.currentRoute.value.name).toBe("reset-password");
  });
});
