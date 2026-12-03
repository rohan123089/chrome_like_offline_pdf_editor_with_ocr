package com.rohanw.nookhome;

import android.content.ComponentName;
import android.content.Intent;

/** One launchable app. */
public class AppEntry {
    public final String label;
    public final String packageName;
    public final String activityName;

    public AppEntry(String label, String packageName, String activityName) {
        this.label = label;
        this.packageName = packageName;
        this.activityName = activityName;
    }

    public String key() {
        return packageName + "/" + activityName;
    }

    public Intent launchIntent() {
        Intent i = new Intent(Intent.ACTION_MAIN);
        i.addCategory(Intent.CATEGORY_LAUNCHER);
        i.setComponent(new ComponentName(packageName, activityName));
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return i;
    }
}
