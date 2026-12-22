// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppLayout from "./AppLayout.vue";

const mounts = { library: 0, separation: 0, logs: 0, project: 0 };

function viewStub(key: keyof typeof mounts, name: string) {
  return defineComponent({
    name,
    setup() {
      mounts[key] += 1;
      return () => h("div", { "data-view": key }, key);
    },
  });
}

function createTestRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", redirect: "/library" },
      { path: "/library", name: "library", component: viewStub("library", "LibraryView") },
      {
        path: "/separate",
        name: "separation",
        component: viewStub("separation", "SeparationView"),
      },
      { path: "/logs", name: "logs", component: viewStub("logs", "LogsView") },
      {
        path: "/activate",
        name: "activate",
        component: defineComponent({ setup: () => () => h("div") }),
      },
      {
        path: "/account",
        name: "account",
        component: defineComponent({ setup: () => () => h("div") }),
      },
      {
        path: "/projects/:projectId",
        name: "project",
        component: viewStub("project", "ProjectWorkspaceView"),
      },
    ],
  });
}

let wrapper: VueWrapper | null = null;

async function settle() {
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 120));
  await flushPromises();
}

async function mountLayout() {
  const router = createTestRouter();
  await router.push("/library");
  await router.isReady();
  wrapper = mount(AppLayout, { attachTo: document.body, global: { plugins: [router] } });
  await settle();
  return { router };
}

beforeEach(() => {
  mounts.library = 0;
  mounts.separation = 0;
  mounts.logs = 0;
  mounts.project = 0;
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

describe("app layout", () => {
  it("keeps the shell mounted and reuses cached views across navigation", async () => {
    const { router } = await mountLayout();
    expect(mounts.library).toBe(1);
    expect(document.querySelectorAll("main")).toHaveLength(1);

    await router.push("/separate");
    await settle();
    expect(mounts.separation).toBe(1);

    await router.push("/library");
    await settle();
    expect(mounts.library).toBe(1);
    expect(document.querySelector('[data-view="separation"]')).toBeNull();

    await router.push("/projects/p1");
    await settle();
    expect(mounts.project).toBe(1);

    await router.push("/library");
    await settle();
    await router.push("/projects/p2");
    await settle();
    expect(mounts.project).toBe(2);
  });

  it("moves focus to the main region after a route change", async () => {
    const { router } = await mountLayout();
    const main = document.querySelector("main");
    expect(main).not.toBeNull();

    await router.push("/separate");
    await settle();

    expect(document.activeElement).toBe(main);
  });
});
