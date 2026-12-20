import { render } from "preact";
import { App } from "./app";
import { Agendar } from "./public/agendar";
import { Landing } from "./public/landing";
import "./styles.css";
import { voltarDoThelinkpays } from "./components/assinar-thelinkpays";

void voltarDoThelinkpays();

/**
 * Superfícies:
 *   /                landing da borracharia
 *   /agendar         agenda pública em 3 passos
 *   /p/<slug>        landing da empresa (tenant pelo link)
 *   /p/<slug>/agendar agenda da empresa
 *   /painel*         painel do dono (Access + PIN)
 */
const path = window.location.pathname.replace(/\/$/, "") || "/";

if (path === "/agendar" || /^\/p\/[^/]+\/agendar$/.test(path)) {
  render(<Agendar />, document.getElementById("app")!);
} else if (path === "/" || /^\/p\/[^/]+$/.test(path)) {
  render(<Landing />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}
