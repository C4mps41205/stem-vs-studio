// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import { describe, expect, it } from "vitest";

import AuthShell from "../components/AuthShell.vue";

const router = createRouter({
  history: createMemoryHistory(),
  routes: [],
});

describe("auth shell", () => {
  const wrapper = mount(AuthShell, {
    props: { title: "Welcome back", description: "Sign in." },
    global: { plugins: [router] },
    slots: {
      default: '<div data-slot="form">Login fields</div>',
      footer: '<a class="footer-link" href="/register">Create account</a>',
    },
  });

  it("renders the page title and description", () => {
    expect(wrapper.get("h1").text()).toBe("Welcome back");
    expect(wrapper.text()).toContain("Sign in.");
  });

  it("renders the brand link that returns to sign in", () => {
    expect(wrapper.find('a[href="/login"]').exists()).toBe(true);
  });

  it("renders default and footer slots", () => {
    expect(wrapper.find('[data-slot="form"]').text()).toBe("Login fields");
    expect(wrapper.find(".footer-link").text()).toBe("Create account");
  });
});
