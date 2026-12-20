import { describe, expect, it } from "vitest";
import {
  isKeepAliveRoute,
  isPopNavigation,
  KEEP_ALIVE_VIEWS,
  resolveScrollTarget,
  routeTransitionName,
} from "./navigation";

describe("route transitions", () => {
  it("uses the cheap fade for the workspace and the full page transition elsewhere", () => {
    expect(routeTransitionName("project")).toBe("workspace");
    expect(routeTransitionName("library")).toBe("page");
    expect(routeTransitionName("separation")).toBe("page");
    expect(routeTransitionName("logs")).toBe("page");
    expect(routeTransitionName("login")).toBe("auth");
    expect(routeTransitionName(undefined)).toBe("auth");
  });
});

describe("keep-alive policy", () => {
  it("caches library and separation only, never the workspace", () => {
    expect(KEEP_ALIVE_VIEWS).toEqual(["LibraryView", "SeparationView"]);
    expect(isKeepAliveRoute("library")).toBe(true);
    expect(isKeepAliveRoute("separation")).toBe(true);
    expect(isKeepAliveRoute("project")).toBe(false);
    expect(isKeepAliveRoute("login")).toBe(false);
  });
});

describe("back/forward detection", () => {
  it("recognizes a pop when the destination entry points at the previous route", () => {
    expect(isPopNavigation({ back: "/library", forward: null }, "/library")).toBe(true);
    expect(isPopNavigation({ back: null, forward: "/library" }, "/library")).toBe(true);
  });

  it("treats plain pushes and missing state as non-pop navigations", () => {
    expect(isPopNavigation({ back: "/login", forward: null }, "/library")).toBe(false);
    expect(isPopNavigation(null, "/library")).toBe(false);
    expect(isPopNavigation({ back: "/library" }, undefined)).toBe(false);
  });
});

describe("scroll target resolution", () => {
  it("prefers the anchor when the route carries a hash", () => {
    expect(
      resolveScrollTarget({
        hash: "#all-projects",
        isPop: true,
        isCachedRoute: true,
        savedPosition: 120,
      })
    ).toEqual({ kind: "hash", hash: "#all-projects" });
  });

  it("restores the saved position only for cached views reached through back/forward", () => {
    expect(
      resolveScrollTarget({ hash: "", isPop: true, isCachedRoute: true, savedPosition: 120 })
    ).toEqual({
      kind: "restore",
      top: 120,
    });
    expect(
      resolveScrollTarget({ hash: "", isPop: true, isCachedRoute: false, savedPosition: 120 })
    ).toEqual({
      kind: "top",
    });
    expect(
      resolveScrollTarget({ hash: "", isPop: false, isCachedRoute: true, savedPosition: 120 })
    ).toEqual({
      kind: "top",
    });
    expect(resolveScrollTarget({ hash: "", isPop: true, isCachedRoute: true })).toEqual({
      kind: "top",
    });
  });
});
