// theme-version: 1
// Light / dark choice. Saved in this browser only; dark is the default.
// index.html applies the saved choice before the page paints, so there is no flash.

export type Theme = "dark" | "light";

const KEY = "tp-theme";
const BAR_COLOUR: Record<Theme, string> = { dark: "#0b1118", light: "#f5f7fa" };

export function readTheme(): Theme {
  try {
    return window.localStorage.getItem(KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", BAR_COLOUR[theme]);
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Private window or blocked storage: the choice just lasts until the page closes.
  }
  applyTheme(theme);
}
