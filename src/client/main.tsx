import React from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "sonner";
import { App } from "./App";
import { AppStoreProvider } from "./store/appStore";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppStoreProvider>
      <App />
      <Toaster
        position="bottom-center"
        richColors
        closeButton
        toastOptions={{
          style: {
            fontFamily: "var(--font)",
            fontSize: "var(--font-size-sm)",
          },
        }}
      />
    </AppStoreProvider>
  </React.StrictMode>
);
