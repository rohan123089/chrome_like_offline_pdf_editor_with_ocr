package com.rohanw.nookhome;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** Ordered pin list as "pkg/activity" keys, comma-separated. */
public class PinStore {
    private static final String PREFS = "nook_home_pins";
    private static final String KEY = "pins";
    private static final String MIGRATED = "pins_v2_pomodoro_only";
    private static final String POMODORO =
            "com.rohanw.nookpomodoro/com.rohanw.nookpomodoro.PomodoroActivity";
    private static final String[] DEFAULTS = new String[] { POMODORO };

    private final SharedPreferences prefs;

    public PinStore(Context ctx) {
        prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.contains(KEY)) {
            saveDefaults();
        } else if (!prefs.getBoolean(MIGRATED, false)) {
            migrateOffKulaAndTrmnl();
        }
    }

    private void saveDefaults() {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < DEFAULTS.length; i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append(DEFAULTS[i]);
        }
        prefs.edit().putString(KEY, sb.toString()).putBoolean(MIGRATED, true).commit();
    }

    /** Drop Kula/TRMNL pins — Library is the bottom bar; TRMNL is sleep-only. */
    private void migrateOffKulaAndTrmnl() {
        List<String> pins = getPins();
        List<String> kept = new ArrayList<String>();
        boolean changed = false;
        for (int i = 0; i < pins.size(); i++) {
            String p = pins.get(i);
            if (p.indexOf("com.rohanw.kulanook") >= 0
                    || p.indexOf("com.bpmct.trmnl_nook_simple_touch") >= 0) {
                changed = true;
                continue;
            }
            kept.add(p);
        }
        if (kept.isEmpty()) {
            kept.add(POMODORO);
            changed = true;
        }
        if (changed) {
            save(kept);
        }
        prefs.edit().putBoolean(MIGRATED, true).commit();
    }

    public List<String> getPins() {
        String raw = prefs.getString(KEY, "");
        List<String> out = new ArrayList<String>();
        if (raw == null || raw.length() == 0) {
            return out;
        }
        String[] parts = raw.split(",");
        Set<String> seen = new LinkedHashSet<String>();
        for (int i = 0; i < parts.length; i++) {
            String p = parts[i].trim();
            if (p.length() > 0 && seen.add(p)) {
                out.add(p);
            }
        }
        return out;
    }

    public boolean isPinned(String key) {
        return getPins().contains(key);
    }

    public void pin(String key) {
        List<String> pins = getPins();
        if (pins.contains(key)) {
            return;
        }
        pins.add(key);
        save(pins);
    }

    public void unpin(String key) {
        List<String> pins = getPins();
        pins.remove(key);
        save(pins);
    }

    public void toggle(String key) {
        if (isPinned(key)) {
            unpin(key);
        } else {
            pin(key);
        }
    }

    private void save(List<String> pins) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < pins.size(); i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append(pins.get(i));
        }
        prefs.edit().putString(KEY, sb.toString()).commit();
    }
}
