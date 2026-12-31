import path from "path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        // Highcharts series modules read already registered series (treemap needs pie and
        // scatter) as they load. Without this, code splitting can run the treemap chunk
        // first, which crashes the production build with a blank page (dev is unaffected).
        strictExecutionOrder: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // Production: pm2 runs the built app on this port and nginx proxies the domains to it.
  preview: {
    host: "127.0.0.1",
    port: 3010,
    strictPort: true,
    allowedHosts: ["ai1.energyosindia.cloud", "pxmatching.energyosindia.cloud"],
  },
});
