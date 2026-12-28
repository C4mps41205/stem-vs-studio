// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requestPasswordReset: vi.fn() }));

vi.mock("../services/auth", () => ({ requestPasswordReset: mocks.requestPasswordReset }));

import ForgotPasswordView from "./ForgotPasswordView.vue";

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/forgot-password", name: "forgot-password", component: ForgotPasswordView },
      { path: "/login", name: "login", component: { template: "<div />" } },
    ],
  });
  await router.push("/forgot-password");
  await router.isReady();
  const wrapper = mount(ForgotPasswordView, { global: { plugins: [router] } });
  return { router, wrapper };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("forgot password view", () => {
  it("confirms the request without revealing whether the email exists", async () => {
    mocks.requestPasswordReset.mockResolvedValue({
      ok: true,
      message: "If the email exists, a reset link will be sent.",
    });
    const { wrapper } = await mountView();

    await wrapper.get('input[type="email"]').setValue("listener@example.com");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.requestPasswordReset).toHaveBeenCalledWith("listener@example.com");
    expect(wrapper.text()).toContain("Check your inbox");
    expect(wrapper.text()).toContain("If an account exists");
    expect(wrapper.find("form").exists()).toBe(false);
  });

  it("shows the submitted email in the confirmation state", async () => {
    mocks.requestPasswordReset.mockResolvedValue({
      ok: true,
      message: "sent",
    });
    const { wrapper } = await mountView();

    await wrapper.get('input[type="email"]').setValue("listener@example.com");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("If an account exists for listener@example.com");
  });

  it("trims whitespace before sending and displaying the email", async () => {
    mocks.requestPasswordReset.mockResolvedValue({
      ok: true,
      message: "sent",
    });
    const { wrapper } = await mountView();

    await wrapper.get('input[type="email"]').setValue("  listener@example.com  ");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.requestPasswordReset).toHaveBeenCalledWith("listener@example.com");
    expect(wrapper.text()).toContain("listener@example.com");
  });

  it("lets the user start over with another email", async () => {
    mocks.requestPasswordReset.mockResolvedValue({ ok: true, message: "sent" });
    const { wrapper } = await mountView();

    await wrapper.get('input[type="email"]').setValue("listener@example.com");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    const startOver = wrapper
      .findAll("button")
      .find((button) => button.text() === "Use a different email");
    expect(startOver).toBeDefined();
    await startOver!.trigger("click");

    const emailInput = wrapper.get('input[type="email"]');
    expect((emailInput.element as HTMLInputElement).value).toBe("");
  });

  it("shows the failure and keeps the form available", async () => {
    mocks.requestPasswordReset.mockRejectedValue(new Error("Too many requests."));
    const { wrapper } = await mountView();

    await wrapper.get('input[type="email"]').setValue("listener@example.com");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[role="alert"]').text()).toContain("Too many requests.");
    expect(wrapper.find("form").exists()).toBe(true);
  });
});
