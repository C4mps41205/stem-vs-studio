// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import LibraryView from "./LibraryView.vue";

const mocks = vi.hoisted(() => ({
  projects: [
    {
      id: "project-1",
      name: "Midnight Mix",
      status: "ready",
      durationMs: 222000,
      sourceFileId: "source-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
  ],
  replace: vi.fn(),
}));

vi.mock("vue-router", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  RouterLink: {
    props: ["to"],
    template: "<a><slot /></a>",
  },
}));

vi.mock("../services/auth", () => ({
  authState: { user: { email: "listener@example.com" } },
  logout: vi.fn(),
}));

vi.mock("../services/projects", () => ({
  createProjectLibrary: () => ({
    projects: { value: mocks.projects },
    status: { value: "ready" },
    error: { value: null },
    load: vi.fn(),
  }),
  filterProjects: (projects: typeof mocks.projects, search: string, status: string) =>
    projects.filter(
      (project) =>
        (!search || project.name.toLowerCase().includes(search.trim().toLowerCase())) &&
        (status === "all" || project.status === status)
    ),
}));

describe("library dashboard", () => {
  it("shows create actions, recent projects, and a scannable project list", () => {
    const wrapper = mount(LibraryView);

    expect(wrapper.get("h1").text()).toBe("Your next mix starts here.");
    expect(wrapper.text()).toContain("Separate a song");
    expect(wrapper.text()).toContain("Browse your projects");
    expect(wrapper.text()).toContain("Recent projects");
    expect(wrapper.text()).toContain("All projects");
    expect(wrapper.text()).toContain("Midnight Mix");
    expect(wrapper.text()).toContain("3:42");
  });
});
