import { expect, test } from "@playwright/test";
import { clusterRail, demo, guardPage, openDemo, proof, signIn, signInWithToken } from "./helpers";

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = guardPage(page);
});
test.afterEach(() => {
  expect(problems, "page errors and CSP violations").toEqual([]);
});

test("alice signs in with GitHub, adds her Vault token and sees demo with both roles", async ({ page }, info) => {
  await signIn(page, "alice");
  await expect(page.getByRole("heading", { name: "Add your credentials" })).toBeVisible();
  await proof(page, info, "1-signed-in-no-credentials");
  await page.getByRole("button", { name: "Vault token", exact: true }).click();
  await page.getByLabel("Vault token", { exact: true }).fill(demo("token", "alice"));
  await page.getByRole("button", { name: "Add Vault token" }).click();
  const rail = clusterRail(page);
  await expect(rail.getByRole("link", { name: "demo" })).toBeVisible();
  await openDemo(page);
  await expect(page.getByRole("status").filter({ hasText: "Opening the cluster" })).toHaveCount(0, { timeout: 30_000 });
  // Kubelook asks for the role only the first time, and an earlier run may have answered: the menu shows both.
  await page.getByRole("button", { name: /^Role: demo · / }).click();
  for (const role of ["devops-role", "viewer-role"])
    await expect(page.getByRole("menuitem", { name: role })).toBeVisible();
  await page.keyboard.press("Escape");
  await proof(page, info, "2-demo-open");
});

test("bob's token allows only viewer-role, so demo opens without asking", async ({ page }, info) => {
  await signInWithToken(page, "bob");
  await clusterRail(page).getByRole("link", { name: "demo" }).click();
  await expect(page.getByText("demo · viewer-role")).toBeVisible();
  await proof(page, info, "demo-of-bob");
});

test("a reload keeps the session; after sign-out and sign-in the saved token copy restores demo", async ({ page }, info) => {
  await signInWithToken(page, "alice");
  await page.reload();
  await expect(clusterRail(page).getByRole("link", { name: "demo" })).toBeVisible();
  await page.getByRole("button", { name: /^Account: / }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toBeVisible();
  await expect(clusterRail(page)).toHaveCount(0);
  await proof(page, info, "1-signed-out");
  await signIn(page, "alice");
  // No token is pasted: the copy this browser saved (IndexedDB) is sent back to the server.
  await expect(clusterRail(page).getByRole("link", { name: "demo" })).toBeVisible();
  await proof(page, info, "2-restored");
});

test("an uploaded kubeconfig adds a cluster that opens", async ({ page }, info) => {
  await signIn(page, "alice");
  await page.getByRole("button", { name: "Kubeconfig", exact: true }).click();
  const form = page.getByRole("form", { name: "Add a kubeconfig" });
  await form.getByLabel("Label").fill("verify-kc");
  await form.getByLabel("Kubeconfig", { exact: true }).fill(demo("kubeconfig"));
  await form.getByRole("button", { name: "Add kubeconfig" }).click();
  // The label heads a group in the rail; the cluster inside it is named after the kubeconfig's context.
  const group = clusterRail(page).getByRole("group", { name: "verify-kc" });
  const link = group.getByRole("link", { name: "kind-kubelook-demo" });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.getByRole("status").filter({ hasText: "Opening the cluster" })).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await proof(page, info, "kubeconfig-cluster-open");
});
