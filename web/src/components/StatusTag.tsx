import type { StatusLook } from "../status";
import { Glyph } from "./Glyph";

/** A word with a glyph and a tone. Never colour alone. */
export function StatusTag({ look, solid = false }: { look: StatusLook; solid?: boolean }) {
  return (
    <span className={`tag tone-${look.tone}${solid ? " tag-solid" : ""}`}>
      <Glyph name={look.glyph} size={13} />
      {look.label}
    </span>
  );
}
