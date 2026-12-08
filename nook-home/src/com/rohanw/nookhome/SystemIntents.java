package com.rohanw.nookhome;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.provider.Settings;

/**
 * B&N hides Settings behind the stock shelf. After Phoenix root the Shop
 * activity is often gone, so taps there crash. Launch Settings / Wi‑Fi by
 * trying a few known intents until one resolves.
 */
public final class SystemIntents {
    private SystemIntents() {}

    public static boolean openSettings(Context ctx) {
        Intent[] tries = new Intent[] {
                // Phoenix / NST: dedicated Nook Settings (more reliable than B&N)
                explicit("com.home.nmyshkin.nooksettings", "com.home.nmyshkin.nooksettings.NookSettings"),
                explicit("com.home.nmyshkin.nooksettings", "com.home.nmyshkin.nooksettings.MainActivity"),
                new Intent(Settings.ACTION_SETTINGS),
                explicit("com.android.settings", "com.android.settings.Settings"),
                explicit("com.android.settings", "com.android.settings.WirelessSettings"),
                explicit("com.bn.nook.settings", "com.bn.nook.settings.Settings"),
                explicit("com.bn.nook.settings", "com.bn.nook.settings.NookSettings"),
        };
        return startFirst(ctx, tries);
    }

    public static boolean openWifi(Context ctx) {
        Intent[] tries = new Intent[] {
                new Intent(Settings.ACTION_WIFI_SETTINGS),
                new Intent(Settings.ACTION_WIRELESS_SETTINGS),
                explicit("com.android.settings", "com.android.settings.wifi.WifiSettings"),
                explicit("com.android.settings", "com.android.settings.WirelessSettings"),
                explicit("com.bn.nook.settings", "com.bn.nook.settings.wifi.WifiSettings"),
        };
        if (startFirst(ctx, tries)) {
            return true;
        }
        // Last resort: dump into general Settings.
        return openSettings(ctx);
    }

    /** Clear default Home so the chooser appears again. */
    public static boolean clearHomeDefault(Context ctx) {
        try {
            PackageManager pm = ctx.getPackageManager();
            Intent home = new Intent(Intent.ACTION_MAIN);
            home.addCategory(Intent.CATEGORY_HOME);
            home.addCategory(Intent.CATEGORY_DEFAULT);
            // Prefer showing the chooser; clearing package preferred activities
            // needs the CLEAR_APP_USER_DATA permission we don't have. Launching
            // the HOME intent with FLAG_ACTIVITY_NEW_TASK still helps if no
            // default is set.
            home.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(Intent.createChooser(home, "Choose Home"));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static Intent explicit(String pkg, String cls) {
        Intent i = new Intent(Intent.ACTION_MAIN);
        i.setComponent(new ComponentName(pkg, cls));
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return i;
    }

    private static boolean startFirst(Context ctx, Intent[] tries) {
        PackageManager pm = ctx.getPackageManager();
        for (int i = 0; i < tries.length; i++) {
            Intent intent = tries[i];
            if (intent.getComponent() == null) {
                intent = new Intent(intent);
                intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }
            try {
                if (intent.resolveActivity(pm) == null && intent.getComponent() == null) {
                    continue;
                }
                ctx.startActivity(intent);
                return true;
            } catch (Exception ignored) {
                // try next
            }
        }
        return false;
    }
}
