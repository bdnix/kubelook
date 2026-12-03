import { expect, test } from "@playwright/test";
import { guardPage, openDemo, openObject, podOf, proof, signInWithToken } from "./helpers";

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = guardPage(page);
});
test.afterEach(() => {
  expect(problems, "page errors and CSP violations").toEqual([]);
});

test("the logs of the orders pod stream in the dock and the search highlights matches", async ({ page }, info) => {
  await signInWithToken(page, "alice");
  await openDemo(page);
  const pod = podOf("orders");
  const drawer = await openObject(page, `ns/shop/core/Pod/${pod}`);
  await drawer.getByRole("tab", { name: "Logs" }).click();
  await drawer.getByRole("button", { name: `Open logs for ${pod}` }).click();
  const dock = page.getByRole("region", { name: "Dock" });
  await expect(dock.getByRole("tab", { name: `Logs: ${pod}` })).toBeVisible();
  await expect(dock.getByText("order processed").first()).toBeVisible();
  await dock.getByLabel("Search").fill("processed");
  await expect(dock.locator("mark").first()).toHaveText("processed");
  await proof(page, info, "logs-with-search");
});
