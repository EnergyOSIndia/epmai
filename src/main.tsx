import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { Provider } from "react-redux";
import { store } from "./store/store";
import { ThemeProvider } from "@/theme/ThemeProvider";
import { LegendColorsProvider } from "@/theme/LegendColorsProvider";
import { router } from "@/router";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Provider store={store}>
      <ThemeProvider>
        <LegendColorsProvider>
          <RouterProvider router={router} />
        </LegendColorsProvider>
      </ThemeProvider>
    </Provider>
  </StrictMode >,
);
