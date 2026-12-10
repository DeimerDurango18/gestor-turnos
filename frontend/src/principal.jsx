import React from "react";
import { createRoot } from "react-dom/client";
import Aplicacion from "./aplicacion.jsx";

createRoot(document.getElementById("raiz")).render(
  <React.StrictMode>
    <Aplicacion />
  </React.StrictMode>,
);
