import { expect, test } from "@playwright/test";
import { editorText, guardPage, kubectl, openDemo, openObject, proof, signInWithToken } from "./helpers";

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = guardPage(page);
});
test.afterEach(() => {
  expect(problems, "page errors and CSP violations").toEqual([]);
});

const region = () =>
  kubectl("-n", "shop", "get", "configmap", "shop-settings", "-o", "jsonpath={.data.region}");

test("the YAML of shop-settings is edited, previewed as a diff, saved, and changed in the cluster", async ({ page }, info) => {
  expect(region()).toBe("eu-west");
  await signInWithToken(page, "alice");
  await openDemo(page);
  const drawer = await openObject(page, "ns/shop/core/ConfigMap/shop-settings");
  await drawer.getByRole("tab", { name: "YAML" }).click();
  await expect.poll(() => editorText(page)).toContain("region: eu-west");
  // The editor is read-only until the access check answers; keys typed before that are dropped.
  await expect(drawer.getByText("You can read this object but not change it.")).toBeHidden();
  try {
    // Click the line itself: Control+Home does not move Monaco's cursor on macOS, so counting lines from the top
    // edits the wrong line there.
    await page.locator(".monaco-editor .view-line", { hasText: "region: eu-west" }).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.keyboard.type("region: verify-north");
    // No Escape to close Monaco's completion popup: Escape closes the drawer.
    await drawer.getByRole("button", { name: "Preview" }).click();
    await expect(drawer.getByLabel("Preview of the change")).toContainText("verify-north");
    await proof(page, info, "1-preview");
    await drawer.getByRole("button", { name: "Save" }).click();
    await expect(drawer.getByText("Saved.")).toBeVisible();
    await proof(page, info, "2-saved");
    expect(region()).toBe("verify-north");
  } finally {
    kubectl("-n", "shop", "patch", "configmap", "shop-settings", "-p", '{"data":{"region":"eu-west"}}');
  }
});

test("the payment-gateway Secret value is masked until it is revealed", async ({ page }, info) => {
  await signInWithToken(page, "alice");
  await openDemo(page);
  await openObject(page, "ns/shop/core/Secret/payment-gateway");
  const data = page.getByRole("region", { name: "Secret data" });
  await expect(data.getByText("••••••••")).toBeVisible();
  await expect(page.getByText("demo-not-a-real-key")).toHaveCount(0);
  await proof(page, info, "1-masked");
  await data.getByRole("button", { name: "Reveal apiKey" }).click();
  await expect(data.getByText("demo-not-a-real-key")).toBeVisible();
  await proof(page, info, "2-revealed");
});
