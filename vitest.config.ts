import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // The fake Beszel server and the write client share process.env.
    fileParallelism: false,
  },
});
