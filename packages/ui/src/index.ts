export const color = {
  light: {
    background: "#ffffff",
    card: "#ffffff",
    surface: "#f3f2ef",
    border: "#e6e4e0",
    text: "#151515",
    muted: "#6e6a64",
    primary: "#151515",
    primaryText: "#ffffff",
    primarySoft: "#f3f2ef",
    accent: "#e5432b",
    accentText: "#ffffff",
    accentSoft: "#fdebe7",
    success: "#1f7a45",
    successBg: "#e3f3e8",
    danger: "#b42318",
    dangerBg: "#fdecea",
  },
  dark: {
    // Carbón cálido, no negro azulado: acompaña al tomate y a las ilustraciones (ADR 0073).
    background: "#131211",
    card: "#1b1a18",
    surface: "#24221f",
    border: "#34312c",
    text: "#f5f4f1",
    muted: "#a3a09a",
    primary: "#f5f4f1",
    primaryText: "#151515",
    primarySoft: "#24221f",
    accent: "#ff5a40",
    accentText: "#ffffff",
    accentSoft: "#3a1a14",
    success: "#5cc98a",
    successBg: "#123322",
    danger: "#f2867c",
    dangerBg: "#3d1512",
  },
} as const;

export type ColorScheme = keyof typeof color;
export type ColorTokens = {
  [Token in keyof (typeof color)["light"]]: string;
};
export type ThemeTokens = ColorTokens;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const radius = { sm: 10, md: 14, lg: 20, pill: 999 } as const;
export const font = { display: "display", text: "text" } as const;

export const typography = {
  family: { display: "Bricolage Grotesque", text: "Hanken Grotesk" },
  size: { xs: 12, sm: 13, md: 15, lg: 18, xl: 24, display: 32 },
  weight: { regular: "400", medium: "500", semibold: "600", bold: "700", extraBold: "800" },
} as const;

export function themeFor(scheme: ColorScheme): ThemeTokens {
  return color[scheme];
}
