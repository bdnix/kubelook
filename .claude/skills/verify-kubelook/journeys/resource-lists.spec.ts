import { expect, test } from "@playwright/test";
import { guardPage, kubectl, openDemo, podOf, proof, signInWithToken } from "./helpers";

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = guardPage(page);
});
test.afterEach(() => {
  expect(problems, "page errors and CSP violations").toEqual([]);
});

test("the Pods list is live: a new pod appears and a deleted one disappears without a reload", async ({ page }, info) => {
  const name = "verify-live-pod";
  kubectl("-n", "shop", "delete", "pod", name, "--ignore-not-found", "--wait=true");
  await signInWithToken(page, "alice");
  await openDemo(page);
  await page.getByRole("navigation", { name: "Resources" }).getByRole("link", { name: "Pods" }).click();
  const grid = page.getByRole("grid", { name: "Pods" });
  await expect(grid.getByText(podOf("orders"))).toBeVisible();
  await proof(page, info, "1-pods");
  try {
    await page.getByRole("searchbox", { name: /Filter Pods/ }).fill(name);
    await expect(grid.getByText(name)).toHaveCount(0);
    kubectl("-n", "shop", "run", name, "--image=busybox:1.37", "--restart=Never", "--", "sleep", "3600");
    await expect(grid.getByText(name)).toBeVisible();
    await proof(page, info, "2-pod-appeared");
    kubectl("-n", "shop", "delete", "pod", name, "--wait=false");
    await expect(grid.getByText(name)).toHaveCount(0, { timeout: 60_000 });
    await proof(page, info, "3-pod-gone");
  } finally {
    kubectl("-n", "shop", "delete", "pod", name, "--ignore-not-found", "--wait=false");
  }
});
