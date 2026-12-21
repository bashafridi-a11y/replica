import { expect, test } from "@playwright/test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const PHOTO = join(__dirname, "..", "..", "backend", "tests", "data", "astronaut.png");

test("upload, check, generate, gallery, delete all", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["127.0.0.1", "localhost"].includes(u.hostname) && u.protocol !== "data:" && u.protocol !== "blob:")
      external.push(r.url());
  });

  await page.goto("/");
  await expect(page.getByText("Test mode: the age and safety checks aren't installed yet. Results are not real.")).toBeVisible();
  await expect(page.getByText("Use photos of yourself, or of people who agreed.")).toBeVisible();

  await page.getByLabel("Your age now").fill("30");
  await page.getByText("Woman", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Woman" })).toBeChecked();
  await page.getByTestId("file-input").setInputFiles(PHOTO);
  await page.getByRole("button", { name: "Check photo" }).click();

  const card = page.getByTestId("check-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Half-body photo");
  await expect(card).toContainText("The age check isn't installed yet");
  await page.screenshot({ path: (process.env.SHOT_DIR ?? "test-results") + "/ultrawide-check.png" });
  await page.getByRole("button", { name: "Continue anyway" }).click();

  await expect(page.getByRole("heading", { name: "Create" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Timeline/ })).toBeDisabled();
  await page.getByLabel("Target age", { exact: true }).fill("50");
  await page.getByRole("button", { name: "Generate" }).click();

  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByAltText("You at 50")).toBeVisible();
  await expect(page.getByAltText("Original photo")).toBeVisible();
  await page.screenshot({ path: (process.env.SHOT_DIR ?? "test-results") + "/ultrawide-results.png" });

  await page.getByRole("link", { name: "Gallery" }).click();
  await expect(page.getByTestId("session-card")).toHaveCount(1);
  await expect(page.getByTestId("session-card")).toContainText("1 result");

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Delete all my photos" }).click();
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("Deleted 1 session.")).toBeVisible();

  await page.getByRole("link", { name: "Gallery" }).click();
  await expect(page.getByTestId("session-card")).toHaveCount(0);
  await expect(page.getByText("No photos yet.")).toBeVisible();

  expect(external).toEqual([]);
});

test("photo without a face is refused with a plain message", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your age now").fill("30");
  await page.getByTestId("file-input").setInputFiles({
    name: "blank.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
      "base64"),
  });
  await page.getByRole("button", { name: "Check photo" }).click();
  await expect(page.getByText("We couldn't find a face in this photo.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue anyway" })).toHaveCount(0);
});

test("age under 18 is refused", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your age now").fill("17");
  await page.getByTestId("file-input").setInputFiles(PHOTO);
  await page.getByRole("button", { name: "Check photo" }).click();
  await expect(page.getByText("Age Machine only works with adults.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue anyway" })).toHaveCount(0);
});
