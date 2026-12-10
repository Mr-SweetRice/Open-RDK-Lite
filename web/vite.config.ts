import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { robotBridge } from "./server/robot-bridge.mjs";
export default defineConfig({
  plugins: [viteSingleFile(), robotBridge()],
  build: { assetsInlineLimit: 1000000, chunkSizeWarningLimit: 2000 },
});
