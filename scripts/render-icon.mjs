import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const sourcePath = resolve("build/icon.svg");
const outputPath = resolve("build/icon.png");
const source = await readFile(sourcePath, "utf8");
const browser = await chromium.launch({
  headless: true,
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--enable-unsafe-swiftshader"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent(
    `<style>html,body{margin:0;width:1024px;height:1024px;background:transparent}svg{display:block;width:1024px;height:1024px}</style>${source}`,
  );
  await page.screenshot({ path: outputPath, omitBackground: true });
} finally {
  await browser.close();
}
