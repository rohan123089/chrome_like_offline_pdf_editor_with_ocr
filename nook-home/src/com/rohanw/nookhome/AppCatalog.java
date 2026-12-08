package com.rohanw.nookhome;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Allowlisted launchable apps only — no stock B&N / system junk. */
public class AppCatalog {
    private static final String[][] ALLOW = new String[][] {
            { "com.rohanw.kulanook", "Kula", "com.rohanw.kulanook.LibraryActivity" },
            { "com.rohanw.nookpomodoro", "Pomodoro", "com.rohanw.nookpomodoro.PomodoroActivity" },
            { "com.bpmct.trmnl_nook_simple_touch", "TRMNL",
                    "com.bpmct.trmnl_nook_simple_touch.DisplayActivity" },
    };

    public static List<AppEntry> loadAll(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        Map byPkg = new HashMap();
        Intent main = new Intent(Intent.ACTION_MAIN, null);
        main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> infos = pm.queryIntentActivities(main, 0);
        if (infos != null) {
            for (int i = 0; i < infos.size(); i++) {
                ResolveInfo ri = infos.get(i);
                if (ri.activityInfo == null) {
                    continue;
                }
                byPkg.put(ri.activityInfo.packageName, ri);
            }
        }

        List<AppEntry> out = new ArrayList<AppEntry>();
        for (int i = 0; i < ALLOW.length; i++) {
            String pkg = ALLOW[i][0];
            String fallbackLabel = ALLOW[i][1];
            String fallbackActivity = ALLOW[i][2];
            ResolveInfo ri = (ResolveInfo) byPkg.get(pkg);
            if (ri != null && ri.activityInfo != null) {
                CharSequence labelCs = ri.loadLabel(pm);
                String label = labelCs == null ? fallbackLabel : labelCs.toString();
                out.add(new AppEntry(label, pkg, ri.activityInfo.name, true));
            } else {
                out.add(new AppEntry(fallbackLabel, pkg, fallbackActivity, false));
            }
        }
        return out;
    }

    public static Map byKey(List entries) {
        Map map = new HashMap();
        for (int i = 0; i < entries.size(); i++) {
            AppEntry e = (AppEntry) entries.get(i);
            map.put(e.key(), e);
            map.put(e.packageName, e);
        }
        return map;
    }

    public static List resolvePins(List all, List pinKeys) {
        Map map = byKey(all);
        List out = new ArrayList();
        for (int i = 0; i < pinKeys.size(); i++) {
            String key = (String) pinKeys.get(i);
            AppEntry e = (AppEntry) map.get(key);
            if (e == null && key.indexOf('/') > 0) {
                e = (AppEntry) map.get(key.substring(0, key.indexOf('/')));
            }
            if (e != null && e.installed) {
                out.add(e);
            }
        }
        return out;
    }
}
