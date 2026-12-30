// Must run first: installs the Trusted Types policy the CSP requires.
import "./security/trustedTypes";
import { createRoot } from "react-dom/client";
import App, { warmUp } from "./App";
import { I18nProvider } from "./i18n/I18n";
import { enableOffline } from "./offline";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

root.replaceChildren(); // the frame drawn by index.html
createRoot(root).render(
  <I18nProvider>
    <App />
  </I18nProvider>,
);

// After the first screen: the rest of the code and the offline copy.
const later = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1200));
addEventListener("load", () => later(() => {
  warmUp();
  enableOffline();
}));
