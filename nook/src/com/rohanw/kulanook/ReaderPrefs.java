package com.rohanw.kulanook;

import org.json.JSONObject;

import java.io.File;

/** Device-wide reader Text settings (font size, family, margins, e-ink refresh). */
public final class ReaderPrefs {
    public static final int FONT_MIN = 14;
    public static final int FONT_MAX = 28;
    public static final int FONT_DEFAULT = 18;
    public static final int MARGIN_NARROW = 0;
    public static final int MARGIN_NORMAL = 1;
    public static final int MARGIN_WIDE = 2;
    public static final int FONT_SERIF = 0;
    public static final int FONT_SANS = 1;
    public static final int REFRESH_MIN = 1;
    public static final int REFRESH_MAX = 12;
    public static final int REFRESH_DEFAULT = 4;

    public int fontSize = FONT_DEFAULT;
    public int margin = MARGIN_NORMAL;
    public int fontFamily = FONT_SERIF;
    /** Full e-ink redraw every N chapter turns (ghosting cleanup). */
    public int refreshEvery = REFRESH_DEFAULT;

    public static ReaderPrefs load(File prefsFile) {
        ReaderPrefs p = new ReaderPrefs();
        if (prefsFile == null || !prefsFile.isFile()) {
            return p;
        }
        try {
            JSONObject o = new JSONObject(ReadingState.readAll(prefsFile));
            p.fontSize = clampFont(o.optInt("fontSize", FONT_DEFAULT));
            p.margin = clampMargin(o.optInt("margin", MARGIN_NORMAL));
            p.fontFamily = clampFamily(o.optInt("fontFamily", FONT_SERIF));
            p.refreshEvery = clampRefresh(o.optInt("refreshEvery", REFRESH_DEFAULT));
        } catch (Exception ignored) {
            // defaults
        }
        return p;
    }

    public void save(File prefsFile) {
        if (prefsFile == null) {
            return;
        }
        try {
            JSONObject o = new JSONObject();
            o.put("fontSize", clampFont(fontSize));
            o.put("margin", clampMargin(margin));
            o.put("fontFamily", clampFamily(fontFamily));
            o.put("refreshEvery", clampRefresh(refreshEvery));
            ReadingState.writeAll(prefsFile, o.toString());
        } catch (Exception ignored) {
            // best-effort
        }
    }

    public int marginPx() {
        if (margin == MARGIN_NARROW) {
            return 6;
        }
        if (margin == MARGIN_WIDE) {
            return 28;
        }
        return 12;
    }

    public String marginLabel() {
        if (margin == MARGIN_NARROW) {
            return "Narrow";
        }
        if (margin == MARGIN_WIDE) {
            return "Wide";
        }
        return "Normal";
    }

    public String fontFamilyCss() {
        return fontFamily == FONT_SANS ? "sans-serif" : "serif";
    }

    public String fontFamilyLabel() {
        return fontFamily == FONT_SANS ? "Sans" : "Serif";
    }

    public static int clampFont(int v) {
        if (v < FONT_MIN) {
            return FONT_MIN;
        }
        if (v > FONT_MAX) {
            return FONT_MAX;
        }
        return v;
    }

    public static int clampMargin(int v) {
        if (v < MARGIN_NARROW) {
            return MARGIN_NARROW;
        }
        if (v > MARGIN_WIDE) {
            return MARGIN_WIDE;
        }
        return v;
    }

    public static int clampFamily(int v) {
        return v == FONT_SANS ? FONT_SANS : FONT_SERIF;
    }

    public static int clampRefresh(int v) {
        if (v < REFRESH_MIN) {
            return REFRESH_MIN;
        }
        if (v > REFRESH_MAX) {
            return REFRESH_MAX;
        }
        return v;
    }
}
