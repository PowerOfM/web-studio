import React from "react";
import ReactDOM from "react-dom/client";
import { IconoirProvider } from "iconoir-react";
import { App } from "./App";
import { AppStoreProvider } from "./store/appStore";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <IconoirProvider
      iconProps={{
        width: "1em",
        height: "1em",
      }}
    >
      <AppStoreProvider>
        <App />
      </AppStoreProvider>
    </IconoirProvider>
  </React.StrictMode>
);
