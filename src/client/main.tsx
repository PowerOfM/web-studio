import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { IconoirProvider } from "iconoir-react";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <IconoirProvider
      iconProps={{
        width: "1em",
        height: "1em",
      }}
    >
      <App />
    </IconoirProvider>
  </React.StrictMode>,
);
