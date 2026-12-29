import { expect, test, type Download, type Page } from "@playwright/test";
import {
  create,
  guardPage,
  helm,
  openAlpha,
  pageLog,
  signInWithToken,
} from "../helpers";

/** The sidebar of the open cluster. */
const resources = (page: Page) =>
  page.getByRole("navigation", { name: "Resources" });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });

async function textOf(download: Download): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream())
    chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// The components are those of hack/it-ecosystem.sh: metrics-server and Flux run for real, the others have their real
// definitions and objects as their controllers write them.
test.describe("the platform features in a browser", () => {
  let problems: string[] = [];
  test.beforeEach(async ({ page }, testInfo) => {
    problems = guardPage(page);
    // a request the server refuses is a bug of the app, even when the page draws something without its answer
    page.on("response", (r) => {
      if (r.status() === 400)
        problems.push(`400 ${r.request().method()} ${r.url()}`);
    });
    await signInWithToken(
      page,
      `e2e-platform-${testInfo.title.replace(/\W+/g, "-").slice(0, 30)}`,
    );
    await openAlpha(page);
  });
  test.afterEach(({ page }, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus)
      console.log(`--- page log of "${testInfo.title}"\n${pageLog(page)}`);
    expect(
      problems,
      "page errors and Content Security Policy violations",
    ).toEqual([]);
  });

  test("the cluster overview shows the node, its measured load and what runs on top", async ({
    page,
  }) => {
    await expect(heading(page, "Overview")).toBeVisible();
    await expect(page.getByRole("link", { name: /^Nodes \d/ })).toContainText(
      "of 1 ready",
    );
    // measured by metrics-server; without it the page has neither
    await expect(page.getByLabel(/^CPU of kubelook-it-alpha/)).toBeVisible();
    await expect(page.getByLabel(/^Memory of kubelook-it-alpha/)).toBeVisible();
    const platform = page.getByRole("list", { name: "Platform" });
    await expect(
      platform.getByRole("listitem").filter({ hasText: "Flux" }),
    ).toContainText("1 failing");
    await expect(
      platform.getByRole("listitem").filter({ hasText: "Karpenter" }),
    ).toBeVisible();
    await expect(
      platform.getByRole("listitem").filter({ hasText: "Vault secrets" }),
    ).toContainText("1 failing");
  });

  test("the resource map draws a namespace and opens the details of a node of it", async ({
    page,
  }) => {
    await resources(page).getByRole("link", { name: "Resource Map" }).click();
    await page.getByRole("button", { name: /^Namespaces/ }).click();
    await page.getByRole("checkbox", { name: "flux-apps" }).click();
    await page.keyboard.press("Escape");
    const map = page.getByRole("main");
    await expect(
      map.getByRole("button", { name: "ConfigMap shop-settings" }),
    ).toBeVisible();
    await expect(
      map.getByRole("button", { name: "Service shop" }),
    ).toBeVisible();
    await expect(
      map.getByRole("button", { name: /^Pod shop-.*, running$/ }),
    ).toBeVisible();
    await map.getByRole("button", { name: "Deployment shop" }).click();
    await expect(
      page.getByRole("complementary", { name: "Details" }),
    ).toContainText("shop");
    await expect(page).toHaveURL(/\/ns\/flux-apps\/apps\/Deployment\/shop/);
  });

  test("the Flux dashboard counts what the real controllers reconciled and opens an object", async ({
    page,
  }) => {
    await page
      .getByRole("region", { name: "FluxCD" })
      .getByRole("link", { name: "Dashboard" })
      .click();
    const controllers = page.getByRole("list", { name: "Controllers" });
    await expect(controllers).toContainText("source-controller healthy");
    await expect(controllers).toContainText("kustomize-controller healthy");
    const counts = (kind: string) =>
      page
        .getByRole("table", { name: "Flux objects" })
        .getByRole("row", { name: new RegExp(`^${kind} `) })
        .getByRole("cell");
    // kind, total, ready, failed, in progress, suspended
    await expect(counts("Kustomization")).toHaveText([
      "Kustomization",
      "3",
      "1",
      "1",
      "0",
      "1",
    ]);
    await expect(counts("OCIRepository")).toHaveText([
      "OCIRepository",
      "2",
      "1",
      "1",
      "0",
      "0",
    ]);

    await page
      .getByRole("button", { name: "Kustomization wrong-path, failed" })
      .click();
    const drawer = page.getByRole("complementary", { name: "Details" });
    await expect(drawer).toContainText("kustomization path not found");
  });

  test("a module page lists its objects with their state, and Karpenter's overlays are there", async ({
    page,
  }) => {
    const modules = page.getByRole("region", { name: "Modules" });
    await modules.getByRole("link", { name: "cert-manager" }).click();
    await expect(heading(page, "cert-manager")).toBeVisible();
    const main = page.getByRole("main");
    await expect(main.getByText("shop", { exact: true }).first()).toBeVisible();
    await expect(
      main.getByText("stuck", { exact: true }).first(),
    ).toBeVisible();
    await main
      .getByRole("link", { name: /Certificates?$/ })
      .first()
      .click();
    const grid = page.getByRole("grid", { name: "Certificates" });
    await expect(grid.getByRole("row", { name: /stuck/ })).toContainText(
      "broken-ca",
    );
    await expect(grid.getByRole("row", { name: /stuck/ })).toContainText(
      "False",
    );
    await expect(grid.getByRole("row", { name: /shop/ })).toContainText("True");

    // served only in v1alpha1, next to the v1 its group prefers
    await modules.getByRole("link", { name: "Karpenter" }).click();
    await main.getByRole("link", { name: "NodeOverlay", exact: true }).click();
    await expect(heading(page, "NodeOverlays")).toBeVisible();
  });

  test("the permissions page ranks the ServiceAccounts by what they may do", async ({
    page,
  }) => {
    await page
      .getByRole("region", { name: "Modules" })
      .getByRole("link", { name: "Permissions" })
      .click();
    await expect(heading(page, "Permissions")).toBeVisible();
    // Flux's controllers are bound to cluster-admin
    await expect(
      page
        .getByRole("table", { name: "ServiceAccounts" })
        .getByRole("row", { name: /source-controller/ }),
    ).toContainText("critical");
  });

  test("the palette opens the pages of the cluster and of its modules", async ({
    page,
  }) => {
    await expect(heading(page, "Overview")).toBeVisible();
    for (const [query, option, title] of [
      ["helm rel", "Helm releases", "Helm"],
      ["cert-man", "cert-manager", "cert-manager"],
      ["resource m", "Resource Map", "Resource Map"],
    ] as const) {
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: "Command palette" });
      await palette.getByRole("combobox", { name: "Go to" }).fill(query);
      await expect(palette.getByRole("option").first()).toHaveText(option);
      await page.keyboard.press("Enter");
      await expect(heading(page, title)).toBeVisible();
    }
  });

  test("the palette jumps to a kind the cluster serves", async ({ page }) => {
    await expect(heading(page, "Overview")).toBeVisible();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await palette.getByRole("combobox", { name: "Go to" }).fill("httprou");
    await expect(palette.getByRole("option")).toHaveText(["HTTPRoutes"]);
    await page.keyboard.press("Enter");
    await expect(heading(page, "HTTPRoutes")).toBeVisible();
    const grid = page.getByRole("grid", { name: "HTTPRoutes" });
    await expect(grid.getByRole("row", { name: /orphan/ })).toContainText(
      "orphan.example.com",
    );
  });

  test("a release made with the Helm CLI is listed and its notes are shown", async ({
    page,
  }) => {
    const name = "e2e-release";
    helm(
      "upgrade",
      "--install",
      name,
      ".it/charts/demo-0.1.0.tgz",
      "-n",
      "demo",
    );
    try {
      await page.reload(); // the list of releases is read every 15 s
      await page
        .getByRole("region", { name: "Helm" })
        .getByRole("link", { name: "Releases" })
        .click();
      const row = page
        .getByRole("table", { name: "Releases" })
        .getByRole("row", { name: new RegExp(name) });
      await expect(row).toContainText("deployed");
      await row.getByRole("button", { name }).click();
      const details = page.getByRole("region", { name: `Release ${name}` });
      await details.getByRole("tab", { name: "Notes" }).click();
      await expect(details).toContainText(`${name} says`);
    } finally {
      helm("uninstall", name, "-n", "demo", "--ignore-not-found");
    }
  });

  test("a field filter narrows a live list, and its matches download as YAML", async ({
    page,
  }) => {
    await resources(page)
      .getByRole("link", { name: "Pods", exact: true })
      .click();
    const grid = page.getByRole("grid", { name: "Pods" });
    await expect(grid.getByRole("button", { name: /^logger-/ })).toBeVisible();
    await page
      .getByLabel("Field filter")
      .fill("metadata.namespace = demo AND metadata.labels.app = shell");
    await expect(grid.getByRole("button", { name: /^logger-/ })).toHaveCount(0);
    await expect(grid.getByRole("button", { name: /^shell-/ })).toBeVisible();

    await page.getByRole("button", { name: "Download matches" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "YAML" }).click();
    const yaml = await textOf(await download);
    expect(yaml.match(/^kind: Pod$/gm)).toHaveLength(1);
    expect(yaml).toMatch(/^ {2}name: shell-/m);
  });

  test("an exported CSV cannot start a formula", async ({ page }) => {
    const remove = create({
      apiVersion: "example.kubelook.dev/v1",
      kind: "Widget",
      metadata: { name: "e2e-formula", namespace: "demo" },
      spec: { size: 1, note: '=HYPERLINK("http://evil.example")' },
    });
    try {
      await page
        .getByRole("region", { name: "Custom Resources" })
        .getByRole("link", { name: "Widget" })
        .click();
      await expect(
        page.getByRole("button", { name: "e2e-formula", exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const download = page.waitForEvent("download");
      await page.getByRole("menuitem", { name: "CSV" }).click();
      const csv = await textOf(await download);
      expect(csv).toContain("'=HYPERLINK");
      expect(csv).not.toMatch(/(^|,|\n)"?=HYPERLINK/);
    } finally {
      remove();
    }
  });
});
