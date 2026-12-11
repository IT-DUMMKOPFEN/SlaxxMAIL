// Kopiert die mitgelieferten Hunspell-Wörterbücher (DE/EN) nach src-tauri/dicts –
// sie werden fest in das Rust-Programm eingebaut (Rechtschreibprüfung mit spellbook).
import { mkdirSync, copyFileSync, existsSync } from "node:fs";
const out = "src-tauri/dicts";
mkdirSync(out, { recursive: true });
for (const [pkg, code] of [["dictionary-de", "de"], ["dictionary-en", "en"]]) {
  for (const ext of ["aff", "dic"]) {
    const src = `node_modules/${pkg}/index.${ext}`;
    if (existsSync(src)) copyFileSync(src, `${out}/${code}.${ext}`);
    else console.warn(`Wörterbuch fehlt: ${src}`);
  }
}
