package com.rohanw.nookhome;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Launchable apps, with a small denylist so the drawer stays usable. */
public class AppCatalog {
    private static final Set DENY = new HashSet();
    static {
        DENY.add("com.android.launcher");
        DENY.add("com.bn.nook.home");
        DENY.add("com.rohanw.nookhome");
        DENY.add("com.android.development");
        DENY.add("com.android.packageinstaller");
        DENY.add("com.android.htmlviewer");
        DENY.add("com.android.globalsearch");
        DENY.add("com.bn.nook.thumbnailservice");
        DENY.add("com.bn.nook.affiledownloadservice");
        DENY.add("com.bn.nook.accessories");
        // Shop / storefront intents are broken after Phoenix Phase 4 — hide them.
        DENY.add("com.bn.nook.shop");
        DENY.add("com.bn.shop");
        DENY.add("com.bn.nook.reader.ui.shop");
    }

    public static List<AppEntry> loadAll(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN, null);
        main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> infos = pm.queryIntentActivities(main, 0);
        List<AppEntry> out = new ArrayList<AppEntry>();
        if (infos == null) {
            return out;
        }
        for (int i = 0; i < infos.size(); i++) {
            ResolveInfo ri = infos.get(i);
            if (ri.activityInfo == null) {
                continue;
            }
            String pkg = ri.activityInfo.packageName;
            if (DENY.contains(pkg)) {
                continue;
            }
            CharSequence labelCs = ri.loadLabel(pm);
            String label = labelCs == null ? pkg : labelCs.toString();
            out.add(new AppEntry(label, pkg, ri.activityInfo.name));
        }
        Collections.sort(out, new Comparator() {
            public int compare(Object a, Object b) {
                AppEntry x = (AppEntry) a;
                AppEntry y = (AppEntry) b;
                return x.label.toLowerCase(Locale.US).compareTo(y.label.toLowerCase(Locale.US));
            }
        });
        return out;
    }

    public static Map byKey(List entries) {
        Map map = new HashMap();
        for (int i = 0; i < entries.size(); i++) {
            AppEntry e = (AppEntry) entries.get(i);
            map.put(e.key(), e);
        }
        return map;
    }

    public static List resolvePins(List all, List pinKeys) {
        Map map = byKey(all);
        List out = new ArrayList();
        for (int i = 0; i < pinKeys.size(); i++) {
            AppEntry e = (AppEntry) map.get(pinKeys.get(i));
            if (e != null) {
                out.add(e);
            }
        }
        return out;
    }
}
