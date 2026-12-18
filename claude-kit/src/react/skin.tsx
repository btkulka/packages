import { createContext, useContext, type CSSProperties } from "react";

// A theme the app hands the kit (ClaudeProvider's `theme`): its own --ck-* values, a class of its own for anything
// variables can't say (a backdrop, glass), and light or dark. Every root the kit draws (the panel, a chat page, the
// drawer, the corner button, menus, the lightbox, the camera, toasts) wears it, portalled ones too, which a rule on
// the app's wrapper can't reach. The theme's look lives with the app; the kit only carries it.

/** A skin for the kit's screens. */
export interface ClaudeTheme {
  /** Its name, on every root as data-ck-skin, so the app's CSS can select it. */
  id: string;
  /** --ck-* variables (and any others the app's own CSS reads), set inline on every root. */
  vars?: Record<string, string>;
  /** A class on every root, for the app's rules: a backdrop, glass, anything variables don't cover. */
  className?: string;
  /** Light or dark, whatever the system says (data-ck-theme). Left out, the system's. */
  scheme?: "light" | "dark";
}

export const SkinContext = createContext<ClaudeTheme | undefined>(undefined);

/** The theme the provider was given, if any. */
export const useSkin = (): ClaudeTheme | undefined => useContext(SkinContext);

/** A root's class, style and data attributes with the theme laid on: `<div {...skinProps(skin, "ck-root ck-panel", className)}>`. */
export function skinProps(skin: ClaudeTheme | undefined, base: string, extra?: string, style?: CSSProperties) {
  return {
    className: [base, skin?.className, extra].filter(Boolean).join(" "),
    style: skin?.vars || style ? ({ ...(skin?.vars as CSSProperties | undefined), ...style } as CSSProperties) : undefined,
    "data-ck-skin": skin?.id,
    "data-ck-theme": skin?.scheme,
  };
}
