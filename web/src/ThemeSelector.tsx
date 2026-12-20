import { useEffect, useState } from "react";

const STORAGE_KEY = "autospec.theme";
const options = ["System", "Light", "Dark"] as const;
type Theme = (typeof options)[number];

function preference(value: string | null): Theme {
  return value === "Light" || value === "Dark" ? value : "System";
}

function loadTheme(): Theme {
  try {
    return preference(localStorage.getItem(STORAGE_KEY));
  } catch {
    return "System";
  }
}

function apply(theme: Theme) {
  // The browser follows OS changes itself when both schemes are allowed.
  document.documentElement.style.colorScheme = theme === "System" ? "light dark" : theme.toLowerCase();
}

let current = loadTheme();
apply(current);

export function ThemeSelector() {
  const [selected, setSelected] = useState(current);

  function select(theme: Theme) {
    current = theme;
    apply(theme);
    setSelected(theme);
  }

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === STORAGE_KEY || event.key === null) select(preference(event.newValue));
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  return (
    <fieldset className="theme-picker" aria-label="Colour theme">
      {options.map((theme) => (
        <label key={theme} title={theme === "System" ? "Follow system theme" : theme + " theme"}>
          <input type="radio" name="theme" aria-label={theme} checked={selected === theme} onChange={() => {
            select(theme);
            try { localStorage.setItem(STORAGE_KEY, theme); } catch { /* Keep the session preference. */ }
          }} />
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {theme === "System" && <><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M12 17v4m-4 0h8" /></>}
            {theme === "Light" && <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>}
            {theme === "Dark" && <path d="M20.8 14.2A9 9 0 0 1 9.8 3.2a9 9 0 1 0 11 11Z" />}
          </svg>
          <span>{theme}</span>
        </label>
      ))}
    </fieldset>
  );
}
