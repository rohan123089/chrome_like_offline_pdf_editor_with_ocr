package com.rohanw.nookhome;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;

/** One launchable app (or an allowlisted stub that is not installed). */
public class AppEntry {
    public final String label;
    public final String packageName;
    public final String activityName;
    public final boolean installed;

    public AppEntry(String label, String packageName, String activityName) {
        this(label, packageName, activityName, true);
    }

    public AppEntry(String label, String packageName, String activityName, boolean installed) {
        this.label = label;
        this.packageName = packageName;
        this.activityName = activityName;
        this.installed = installed;
    }

    public String key() {
        if (activityName == null || activityName.length() == 0) {
            return packageName;
        }
        return packageName + "/" + activityName;
    }

    public Intent launchIntent(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        Intent launch = pm.getLaunchIntentForPackage(packageName);
        if (launch != null) {
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            return launch;
        }
        if (activityName == null || activityName.length() == 0) {
            return null;
        }
        Intent i = new Intent(Intent.ACTION_MAIN);
        i.addCategory(Intent.CATEGORY_LAUNCHER);
        i.setComponent(new ComponentName(packageName, activityName));
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return i;
    }

    /** @deprecated use {@link #launchIntent(Context)} */
    public Intent launchIntent() {
        Intent i = new Intent(Intent.ACTION_MAIN);
        i.addCategory(Intent.CATEGORY_LAUNCHER);
        if (activityName != null && activityName.length() > 0) {
            i.setComponent(new ComponentName(packageName, activityName));
        } else {
            i.setPackage(packageName);
        }
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return i;
    }
}
