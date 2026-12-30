import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { guardPage, podOf, root } from "../helpers";

const PORT = "17654";
const NAME = "kubelook-it-local";
const LINK = /http:\/\/127\.0\.0\.1:\d+\/auth\/local\/open\?key=\S+/g;

/** Runs `kubelook local` of the image under test on this machine's network, with a directory of kubeconfigs. */
async function start(): Promise<{
  links: () => string[];
  enter: () => void;
  stop: () => void;
}> {
  const dir = mkdtempSync(join(tmpdir(), "kubelook-local-"));
  chmodSync(dir, 0o755); // the container has a user of its own
  const alpha = join(root, ".it", "kubeconfig-alpha-host.yaml");
  copyFileSync(alpha, join(dir, "config"));
  // A second cluster, which is switched off.
  writeFileSync(
    join(dir, "off.yaml"),
    readFileSync(alpha, "utf8")
      .replace(/server: .*/, "server: https://127.0.0.1:1")
      .replaceAll("kind-kubelook-it-alpha", "switched-off"),
  );
  for (const f of ["config", "off.yaml"]) chmodSync(join(dir, f), 0o644);
  const remove = () =>
    execFileSync("docker", ["rm", "-f", NAME], { stdio: "ignore" });
  remove();
  const run = ["run", "--rm", "-i", "--name", NAME, "--network", "host"];
  const local = ["local", "--port", PORT, "--kube-dir", "/kube"];
  const p = spawn("docker", [
    ...run,
    ...["-v", `${dir}:/kube:ro`, "kubelook:dev"],
    ...local,
    ...["--data-dir", "/data"],
  ]);
  let out = "";
  for (const stream of [p.stdout, p.stderr])
    stream.on("data", (b: Buffer) => (out += b.toString()));
  await expect.poll(() => out, { timeout: 30_000 }).toMatch(LINK);
  return {
    links: () => out.match(LINK) ?? [],
    enter: () => void p.stdin.write("\n"),
    stop: remove,
  };
}

test.describe("kubelook local", () => {
  test("one link opens the clusters of the kubeconfigs on this machine, and only once", async ({
    page,
    browser,
  }) => {
    const problems = guardPage(page);
    const local = await start();
    try {
      await page.goto(local.links()[0] ?? "");
      const clusters = page.getByRole("navigation", { name: "Clusters" });
      await clusters
        .getByRole("link", { name: "kind-kubelook-it-alpha" })
        .click();
      await page
        .getByRole("navigation", { name: "Resources" })
        .getByRole("link", { name: "Pods" })
        .click();
      await expect(
        page.getByRole("grid", { name: "Pods" }).getByText(podOf("web")),
      ).toBeVisible();
      expect(problems).toEqual([]);

      await clusters.getByRole("link", { name: "switched-off" }).click();
      await expect(page.getByText("No connection to the cluster")).toBeVisible();
      await expect(page.getByText(/connection refused/)).toBeVisible();

      const other: Page = await (await browser.newContext()).newPage();
      await other.goto(local.links()[0] ?? "");
      await expect(other.getByText("This link was used already.")).toBeVisible();
      local.enter();
      await expect.poll(() => local.links().length).toBe(2);
      await other.goto(local.links()[1] ?? "");
      await expect(
        other.getByRole("navigation", { name: "Clusters" }),
      ).toBeVisible();
      await other.context().close();
    } finally {
      local.stop();
    }
  });
});
