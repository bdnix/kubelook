import { expect, test } from "@playwright/test";
import { guardPage, openDemo, openObject, podOf, proof, signInWithToken } from "./helpers";

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = guardPage(page);
});
test.afterEach(() => {
  expect(problems, "page errors and CSP violations").toEqual([]);
});

test("a shell in the worker pod runs a command and reads the pod's file", async ({ page }, info) => {
  await signInWithToken(page, "alice");
  await openDemo(page);
  await openObject(page, `ns/shop/core/Pod/${podOf("worker")}`);
  await page.getByRole("button", { name: "Open shell" }).click();
  const dock = page.getByRole("region", { name: "Dock" });
  await expect(dock.getByRole("tab", { name: /Shell/ })).toBeVisible();
  const terminal = dock.locator(".xterm");
  await expect(terminal).toBeVisible();
  // Wait for the prompt: input sent before /bin/bash has failed stops the fallback to /bin/sh (busybox has no bash),
  // and the shell then ends with "The shell ended unexpectedly."
  await expect(terminal).toContainText(/[#$] /);
  await terminal.click();
  await page.keyboard.type("echo verify-$((40+2)); cat /data/hello.txt\n");
  await expect(terminal).toContainText("verify-42");
  await expect(terminal).toContainText("hello from the worker");
  await proof(page, info, "shell");
});

test("the Files tab of the worker pod browses into /data", async ({ page }, info) => {
  await signInWithToken(page, "alice");
  await openDemo(page);
  const drawer = await openObject(page, `ns/shop/core/Pod/${podOf("worker")}`);
  await drawer.getByRole("tab", { name: "Files" }).click();
  const list = drawer.getByRole("table", { name: "Files" });
  await expect(list.getByRole("button", { name: "etc", exact: true })).toBeVisible();
  await list.getByRole("button", { name: "data", exact: true }).click();
  await expect(list.getByText("hello.txt")).toBeVisible();
  await proof(page, info, "files-data");
});
