import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "agemachine-e2e-"));
const PORT = 8799;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  use: { baseURL: `http://127.0.0.1:${PORT}`, viewport: { width: 2560, height: 720 } },
  webServer: {
    command:
      `.venv/bin/python -c "from agemachine import offline; offline.install(); ` +
      `import uvicorn; from agemachine.main import create_app; ` +
      `uvicorn.run(create_app(), host='127.0.0.1', port=${PORT}, log_level='warning')"`,
    cwd: "..",
    env: { AGEMACHINE_HOME: home, PYTHONPATH: "backend" },
    url: `http://127.0.0.1:${PORT}/api/status`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
