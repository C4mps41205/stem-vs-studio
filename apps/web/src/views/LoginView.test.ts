// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../services/api";

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  initializeSession: vi.fn(),
}));

vi.mock("../services/auth", () => ({
  authState: { status: "anonymous", sessionError: null, user: null },
  initializeSession: mocks.initializeSession,
  login: mocks.login,
}));

vi.mock("../platform/electron", () => ({ isElectronRuntime: () => false }));

import LoginView from "./LoginView.vue";

const credentials = { email: "listener@example.com", password: "a-strong-password" };

async function createTestRouter(): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login", name: "login", component: LoginView },
      { path: "/library", name: "library", component: { template: "<div />" } },
      { path: "/forgot-password", name: "forgot-password", component: { template: "<div />" } },
      { path: "/register", name: "register", component: { template: "<div />" } },
    ],
  });
  await router.push("/login");
  await router.isReady();
  return router;
}

async function mountLogin() {
  const router = await createTestRouter();
  const wrapper = mount(LoginView, { global: { plugins: [router] } });
  return { router, wrapper };
}

async function submitCredentials(wrapper: Awaited<ReturnType<typeof mountLogin>>["wrapper"]) {
  await wrapper.get('input[type="email"]').setValue(credentials.email);
  await wrapper.get('input[type="password"]').setValue(credentials.password);
  await wrapper.get("form").trigger("submit");
  await flushPromises();
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("login view", () => {
  it("asks for a two-factor code when the password step requires it", async () => {
    mocks.login.mockResolvedValueOnce({ requiresTwoFactor: true });
    const { router, wrapper } = await mountLogin();

    await submitCredentials(wrapper);

    expect(mocks.login).toHaveBeenCalledWith(credentials);
    expect(wrapper.get("h1").text()).toBe("Two-factor authentication");
    expect(wrapper.find("#login-two-factor").exists()).toBe(true);
    expect(router.currentRoute.value.name).toBe("login");
  });

  it("verifies the authenticator code and redirects", async () => {
    mocks.login
      .mockResolvedValueOnce({ requiresTwoFactor: true })
      .mockResolvedValueOnce({ requiresTwoFactor: false });
    const { router, wrapper } = await mountLogin();

    await submitCredentials(wrapper);
    await wrapper.get("#login-two-factor").setValue("123456");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.login).toHaveBeenLastCalledWith({ ...credentials, totpCode: "123456" });
    expect(router.currentRoute.value.name).toBe("library");
  });

  it("sends a recovery code when recovery mode is selected", async () => {
    mocks.login
      .mockResolvedValueOnce({ requiresTwoFactor: true })
      .mockResolvedValueOnce({ requiresTwoFactor: false });
    const { wrapper } = await mountLogin();

    await submitCredentials(wrapper);
    const toggle = wrapper
      .findAll("button")
      .find((button) => button.text() === "Use a recovery code");
    expect(toggle).toBeDefined();
    await toggle!.trigger("click");

    await wrapper.get("#login-recovery-code").setValue("ABCD1234X");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.login).toHaveBeenLastCalledWith({ ...credentials, recoveryCode: "ABCD1234X" });
  });

  it("keeps the two-factor step when the code is rejected", async () => {
    mocks.login
      .mockResolvedValueOnce({ requiresTwoFactor: true })
      .mockRejectedValueOnce(
        new ApiError(401, "invalid_two_factor_code", "Invalid two-factor code.")
      );
    const { router, wrapper } = await mountLogin();

    await submitCredentials(wrapper);
    await wrapper.get("#login-two-factor").setValue("000000");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[role="alert"]').text()).toContain("Invalid two-factor code.");
    expect(wrapper.find("#login-two-factor").exists()).toBe(true);
    expect(router.currentRoute.value.name).toBe("login");
  });

  it("validates the authenticator code before calling the API", async () => {
    mocks.login.mockResolvedValueOnce({ requiresTwoFactor: true });
    const { wrapper } = await mountLogin();

    await submitCredentials(wrapper);
    await wrapper.get("#login-two-factor").setValue("abc");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.login).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[role="alert"]').text()).toContain("six-digit code");
  });

  it("blocks an empty two-factor code with a local message", async () => {
    mocks.login.mockResolvedValueOnce({ requiresTwoFactor: true });
    const { wrapper } = await mountLogin();

    await submitCredentials(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.login).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[role="alert"]').text()).toContain("Enter your two-factor code");
    expect(wrapper.find("#login-two-factor").exists()).toBe(true);
  });

  it("surfaces feedback when two-factor is still required after submission", async () => {
    mocks.login
      .mockResolvedValueOnce({ requiresTwoFactor: true })
      .mockResolvedValueOnce({ requiresTwoFactor: true });
    const { wrapper } = await mountLogin();

    await submitCredentials(wrapper);
    await wrapper.get("#login-two-factor").setValue("123456");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.login).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[role="alert"]').text()).toContain("Verification is still required");
    expect(wrapper.find("#login-two-factor").exists()).toBe(true);
  });

  it("returns to credentials when changing account during two-factor", async () => {
    mocks.login.mockResolvedValueOnce({ requiresTwoFactor: true });
    const { wrapper } = await mountLogin();

    await submitCredentials(wrapper);
    expect(wrapper.find("#login-two-factor").exists()).toBe(true);

    const change = wrapper.findAll("button").find((button) => button.text() === "Change account");
    expect(change).toBeDefined();
    await change!.trigger("click");

    expect(wrapper.find("#login-email").exists()).toBe(true);
    expect(wrapper.find("#login-two-factor").exists()).toBe(false);
    expect(wrapper.get("h1").text()).toBe("Welcome back");
  });

  it("restores numeric constraints when switching back to authenticator", async () => {
    mocks.login.mockResolvedValueOnce({ requiresTwoFactor: true });
    const { wrapper } = await mountLogin();

    await submitCredentials(wrapper);

    const toRecovery = wrapper
      .findAll("button")
      .find((button) => button.text() === "Use a recovery code");
    expect(toRecovery).toBeDefined();
    await toRecovery!.trigger("click");

    const recoveryInput = wrapper.get("#login-recovery-code").element as HTMLInputElement;
    expect(recoveryInput.getAttribute("inputmode")).toBeNull();
    expect(recoveryInput.getAttribute("maxlength")).toBeNull();

    const toAuthenticator = wrapper
      .findAll("button")
      .find((button) => button.text() === "Use an authenticator code");
    await toAuthenticator!.trigger("click");

    const codeInput = wrapper.get("#login-two-factor").element as HTMLInputElement;
    expect(codeInput.getAttribute("inputmode")).toBe("numeric");
    expect(codeInput.getAttribute("maxlength")).toBe("6");
  });

  it("hides route notices once the two-factor step starts", async () => {
    mocks.login.mockResolvedValueOnce({ requiresTwoFactor: true });
    const router = await createTestRouter();
    await router.push({ path: "/login", query: { notice: "logout-failed" } });
    await router.isReady();
    const wrapper = mount(LoginView, { global: { plugins: [router] } });

    expect(wrapper.find('[role="status"]').exists()).toBe(true);

    await submitCredentials(wrapper);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });
});
