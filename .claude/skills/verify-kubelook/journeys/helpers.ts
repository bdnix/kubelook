import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, type TestInfo } from "@playwright/test";

const skill = join(dirname(fileURLToPath(import.meta.url)), "..");

/** A toolbox command of the demo stack: demo("token", "bob"), demo("kubectl", "get", "pods", "-A"). */
export function demo(...args: string[]): string {
  return execFileSync(join(skill, "scripts", "demo.sh"), args, {
    encoding: "utf8",
  }).trim();
}

/** kubectl against the demo cluster as cluster-admin: the second view that proves a side effect. */
export function kubectl(...args: string[]): string {
  return demo("kubectl", ...args);
}

/** The running pod of a Deployment in the namespace shop: "orders", "worker" or "web". */
export function podOf(app: string): string {
  return kubectl(
    "-n", "shop", "get", "pods", "-l", `app=${app}`,
    "--field-selector=status.phase=Running",
    "-o", "jsonpath={.items[0].metadata.name}",
  );
}

/** Signs in with GitHub through the stand-in as a demo user (alice or bob). */
export async function signIn(page: Page, user = "alice"): Promise<void> {
  demo("signin-as", user);
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with GitHub" }).click();
}

/** Signs in and pastes the user's Vault token; ends with the cluster demo in the rail. */
export async function signInWithToken(page: Page, user = "alice"): Promise<void> {
  await signIn(page, user);
  await expect(page.getByRole("heading", { name: "Add your credentials" })).toBeVisible();
  await page.getByRole("button", { name: "Vault token", exact: true }).click();
  await page.getByLabel("Vault token", { exact: true }).fill(demo("token", user));
  await page.getByRole("button", { name: "Add Vault token" }).click();
  await expect(clusterRail(page).getByRole("link", { name: "demo" })).toBeVisible();
}

export function clusterRail(page: Page) {
  return page.getByRole("navigation", { name: "Clusters" });
}

/** Answers "Open demo as", which is asked once per user and cluster, and only of somebody with several roles. */
async function chooseRole(page: Page, role: string): Promise<void> {
  const ask = page.getByRole("heading", { name: "Open demo as" });
  const open = page.getByText(/demo · /);
  await expect(ask.or(open).first()).toBeVisible();
  if (await ask.isVisible()) await page.getByRole("button", { name: role, exact: true }).click();
}

/** Opens the Vault cluster demo from the rail (its first use mints the cluster credentials in Vault). */
export async function openDemo(page: Page, role = "devops-role"): Promise<void> {
  await clusterRail(page).getByRole("link", { name: "demo" }).click();
  await expect(page).toHaveURL(/\/c\/v(:|%3A)demo/);
  await chooseRole(page, role);
}

/** The details drawer of an object, opened by its URL. */
export async function openObject(page: Page, path: string) {
  await page.goto(`/c/v%3Ademo/${path}`);
  await chooseRole(page, "devops-role");
  return page.getByRole("complementary", { name: "Details" });
}

/** The text of the Monaco editor (it draws lines in `.view-line` elements, which have no role). */
export async function editorText(page: Page): Promise<string> {
  const lines = await page.locator(".monaco-editor .view-line").allInnerTexts();
  return lines.join("\n").replaceAll("\u00a0", " ");
}

/**
 * Proof of one step: a full-page screenshot and the ARIA snapshot of the page, under
 * evidence/<run-id>/proof/<journey>/<step>.{png,aria.yml}. Take one after the action, showing the resulting state.
 */
export async function proof(page: Page, info: TestInfo, step: string): Promise<void> {
  const run = process.env["VERIFY_RUN_ID"] ?? "adhoc";
  const slug = info.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const dir = join(skill, "evidence", run, "proof", slug);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${step}.png`), fullPage: true });
  writeFileSync(join(dir, `${step}.aria.yml`), await page.locator("body").ariaSnapshot());
}

/** Collects uncaught page errors and Content Security Policy violations; a journey must end with none. */
export function guardPage(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (e) => {
    // Monaco rejects with "Canceled" whenever it abandons a request; that is its normal cancelling.
    if (e.message !== "Canceled") problems.push(`page error: ${e.message}`);
  });
  page.on("console", (m) => {
    if (m.text().includes("Content Security Policy")) problems.push(`console: ${m.text()}`);
  });
  return problems;
}
