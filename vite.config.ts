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
});
