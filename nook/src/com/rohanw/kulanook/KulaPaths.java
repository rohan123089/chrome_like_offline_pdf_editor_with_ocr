package com.rohanw.kulanook;

import android.content.Context;
import android.os.Environment;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Library folders on the Nook.
 * USB MSC parks {@code /media/My Files} on the PC — while plugged in that path
 * vanishes — so we also keep a copy under the app files dir (ADB-pushed from Kula).
 */
public final class KulaPaths {
    private KulaPaths() {}

    public static final String FOLDER_NAME = "Kula";

    /** True when the USB mass-storage share is mounted on the PC (My Files gone). */
    public static boolean mediaUnmounted() {
        File media = new File("/media");
        File myFiles = new File("/media/My Files");
        return media.isDirectory() && !myFiles.isDirectory();
    }

    public static File mediaLibraryRoot() {
        return new File("/media/My Files", FOLDER_NAME);
    }

    /** Always-available copy (survives USB MSC). Created on first use. */
    public static File internalLibraryRoot(Context ctx) {
        File f = new File(ctx.getFilesDir(), FOLDER_NAME);
        if (!f.exists()) {
            f.mkdirs();
        }
        return f;
    }

    private static boolean hasIndex(File root) {
        return root != null && root.isDirectory() && indexFile(root).isFile();
    }

    /**
     * When the library was last written by Kula ("updated" in index.json, ISO-8601 so it
     * sorts as text). File mtimes are unreliable across ADB pushes and USB copies.
     */
    private static String indexStamp(File root) {
        File idx = indexFile(root);
        if (!idx.isFile()) {
            return "";
        }
        try {
            return new org.json.JSONObject(ReadingState.readAll(idx)).optString("updated", "");
        } catch (Exception e) {
            return "";
        }
    }

    /**
     * Prefer My Files when the USB share is back on the device; otherwise the
     * internal ADB copy so Library still works while plugged into the PC.
     */
    public static File libraryRoot(Context ctx) {
        File media = mediaLibraryRoot();
        File internal = internalLibraryRoot(ctx);
        boolean mediaOk = hasIndex(media);
        boolean internalOk = hasIndex(internal);
        if (mediaOk && internalOk) {
            // Ties go to internal: it is the copy Kula pushes to directly.
            return indexStamp(media).compareTo(indexStamp(internal)) > 0 ? media : internal;
        }
        if (mediaOk) {
            return media;
        }
        if (internalOk) {
            return internal;
        }
        // Fallbacks when nothing has been sent yet.
        if (media.isDirectory()) {
            return media;
        }
        File[] candidates = new File[] {
            new File(Environment.getExternalStorageDirectory(), FOLDER_NAME),
            new File("/sdcard", FOLDER_NAME),
        };
        for (int i = 0; i < candidates.length; i++) {
            if (candidates[i] != null && candidates[i].isDirectory()) {
                return candidates[i];
            }
        }
        return internal;
    }

    /** No-Context callers (legacy): media first, then sdcard. Prefer {@link #libraryRoot(Context)}. */
    public static File libraryRoot() {
        File media = mediaLibraryRoot();
        if (media.isDirectory()) {
            return media;
        }
        File fallback = new File(Environment.getExternalStorageDirectory(), FOLDER_NAME);
        if (!fallback.exists()) {
            fallback.mkdirs();
        }
        return fallback;
    }

    /**
     * When My Files is mounted, copy newer bundles into the internal folder so
     * the next USB-plugged session still has them without waiting for ADB.
     * @return number of item folders copied/updated
     */
    public static int ingestMediaIntoInternal(Context ctx) {
        File media = mediaLibraryRoot();
        if (!hasIndex(media)) {
            return 0;
        }
        File internal = internalLibraryRoot(ctx);
        // Only fold USB in when it is genuinely newer than what we already hold; file
        // mtimes alone let a stale USB copy overwrite a fresh ADB/Wi-Fi library.
        if (hasIndex(internal) && indexStamp(media).compareTo(indexStamp(internal)) <= 0) {
            return 0;
        }
        int copied = 0;
        File[] kids = media.listFiles();
        if (kids != null) {
            for (int i = 0; i < kids.length; i++) {
                File src = kids[i];
                if (src == null) {
                    continue;
                }
                String name = src.getName();
                if (src.isFile()) {
                    if ("state.json".equals(name)) {
                        continue;
                    }
                    if (copyFileIfNewer(src, new File(internal, name))) {
                        copied += 1;
                    }
                } else if (src.isDirectory() && metaFile(src).isFile()) {
                    File dst = new File(internal, name);
                    if (copyItemDir(src, dst)) {
                        copied += 1;
                    }
                    syncReadingState(src, dst);
                }
            }
        }
        return copied;
    }

    /** Keep the most recently updated reading position in both copies of an item. */
    private static void syncReadingState(File a, File b) {
        File fa = stateFile(a);
        File fb = stateFile(b);
        try {
            long ta = fa.isFile() ? ReadingState.load(fa).lastRead : -1L;
            long tb = fb.isFile() ? ReadingState.load(fb).lastRead : -1L;
            if (ta > tb) {
                ReadingState.load(fa).save(fb);
            } else if (tb > ta) {
                ReadingState.load(fb).save(fa);
            }
        } catch (Exception ignored) {
        }
    }

    private static boolean copyItemDir(File src, File dst) {
        if (!dst.exists() && !dst.mkdirs()) {
            return false;
        }
        boolean any = false;
        File[] files = src.listFiles();
        if (files == null) {
            return false;
        }
        for (int i = 0; i < files.length; i++) {
            File f = files[i];
            if (f == null || !f.isFile()) {
                continue;
            }
            // Keep the Nook's own resume position if present.
            if ("state.json".equals(f.getName()) && new File(dst, "state.json").isFile()) {
                continue;
            }
            if (copyFileIfNewer(f, new File(dst, f.getName()))) {
                any = true;
            }
        }
        return any;
    }

    private static boolean copyFileIfNewer(File src, File dst) {
        if (!src.isFile()) {
            return false;
        }
        if (dst.isFile() && dst.lastModified() >= src.lastModified()) {
            return false;
        }
        try {
            InputStream in = new FileInputStream(src);
            try {
                OutputStream out = new FileOutputStream(dst);
                try {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                    }
                } finally {
                    out.close();
                }
            } finally {
                in.close();
            }
            dst.setLastModified(src.lastModified());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static File indexFile(File root) {
        return new File(root, "index.json");
    }

    public static File prefsFile(File root) {
        return new File(root, "prefs.json");
    }

    public static File sleepImage(File root) {
        return new File(root, "sleep.png");
    }

    public static File sleepInfo(File root) {
        return new File(root, "sleep-info.json");
    }

    public static File itemDir(File root, String folder) {
        return new File(root, folder);
    }

    public static File metaFile(File itemDir) {
        return new File(itemDir, "meta.json");
    }

    public static File stateFile(File itemDir) {
        return new File(itemDir, "state.json");
    }

    public static File coverFile(File itemDir) {
        return new File(itemDir, "cover.png");
    }
}
