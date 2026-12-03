package com.rohanw.kulanook;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** One Library row from index.json (or a scanned item folder). */
public final class BundleIndex {
    public static final class Item {
        public String id;
        public String title;
        public String type;
        public String folder;
        public String hash;
        public File dir;
        public ReadingState state;
        public int chapterCount;

        public String typeLabel() {
            if (type != null && type.equalsIgnoreCase("book")) {
                return "Book";
            }
            return "Note";
        }

        public String progressLabel() {
            if (chapterCount <= 0) {
                return typeLabel();
            }
            int ch = state != null ? state.chapter + 1 : 1;
            if (ch < 1) {
                ch = 1;
            }
            if (ch > chapterCount) {
                ch = chapterCount;
            }
            return typeLabel() + " · Chapter " + ch + " of " + chapterCount;
        }

        public long lastReadTime() {
            return state != null ? state.lastRead : 0L;
        }
    }

    public static List<Item> load(File root) {
        List<Item> items = new ArrayList<Item>();
        if (root == null || !root.isDirectory()) {
            return items;
        }
        File indexFile = KulaPaths.indexFile(root);
        if (indexFile.isFile()) {
            try {
                String json = ReadingState.readAll(indexFile);
                JSONObject o = new JSONObject(json);
                JSONArray arr = o.optJSONArray("items");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject it = arr.optJSONObject(i);
                        if (it == null) {
                            continue;
                        }
                        Item item = fromJson(root, it);
                        if (item != null) {
                            items.add(item);
                        }
                    }
                }
            } catch (Exception ignored) {
                // fall through to scan
            }
        }
        if (items.isEmpty()) {
            File[] kids = root.listFiles();
            if (kids != null) {
                for (int i = 0; i < kids.length; i++) {
                    File dir = kids[i];
                    if (dir != null && dir.isDirectory() && KulaPaths.metaFile(dir).isFile()) {
                        Item item = fromDir(dir);
                        if (item != null) {
                            items.add(item);
                        }
                    }
                }
            }
        }
        enrich(items);
        return items;
    }

    private static Item fromJson(File root, JSONObject it) {
        String folder = it.optString("folder", it.optString("id", ""));
        if (folder.length() == 0) {
            return null;
        }
        File dir = KulaPaths.itemDir(root, folder);
        if (!dir.isDirectory()) {
            return null;
        }
        Item item = new Item();
        item.id = it.optString("id", folder);
        item.title = it.optString("title", folder);
        item.type = it.optString("type", "note");
        item.folder = folder;
        item.hash = it.optString("hash", "");
        item.dir = dir;
        return item;
    }

    private static Item fromDir(File dir) {
        try {
            JSONObject meta = new JSONObject(ReadingState.readAll(KulaPaths.metaFile(dir)));
            Item item = new Item();
            item.id = meta.optString("id", dir.getName());
            item.title = meta.optString("title", dir.getName());
            item.type = meta.optString("type", "note");
            item.folder = dir.getName();
            item.hash = meta.optString("contentHash", "");
            item.dir = dir;
            return item;
        } catch (Exception e) {
            return null;
        }
    }

    private static void enrich(List<Item> items) {
        for (int i = 0; i < items.size(); i++) {
            Item item = items.get(i);
            item.state = ReadingState.load(KulaPaths.stateFile(item.dir));
            item.chapterCount = countChapters(item.dir);
            if (item.title == null || item.title.length() == 0) {
                item.title = item.folder;
            }
        }
    }

    public static int countChapters(File dir) {
        int n = 0;
        if (dir == null || !dir.isDirectory()) {
            return 0;
        }
        File meta = KulaPaths.metaFile(dir);
        if (meta.isFile()) {
            try {
                JSONObject o = new JSONObject(ReadingState.readAll(meta));
                JSONArray chapters = o.optJSONArray("chapters");
                if (chapters != null) {
                    return chapters.length();
                }
            } catch (Exception ignored) {
            }
        }
        File[] files = dir.listFiles();
        if (files != null) {
            for (int i = 0; i < files.length; i++) {
                String name = files[i].getName();
                if (name.startsWith("ch-") && name.endsWith(".html")) {
                    n++;
                }
            }
        }
        return n;
    }

    public static List<String> chapterFiles(File dir) {
        List<String> names = new ArrayList<String>();
        File meta = KulaPaths.metaFile(dir);
        if (meta.isFile()) {
            try {
                JSONObject o = new JSONObject(ReadingState.readAll(meta));
                JSONArray chapters = o.optJSONArray("chapters");
                if (chapters != null) {
                    for (int i = 0; i < chapters.length(); i++) {
                        JSONObject ch = chapters.optJSONObject(i);
                        if (ch != null) {
                            String file = ch.optString("file", "");
                            if (file.length() > 0) {
                                names.add(file);
                            }
                        }
                    }
                    if (!names.isEmpty()) {
                        return names;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        File[] files = dir.listFiles();
        if (files != null) {
            for (int i = 0; i < files.length; i++) {
                String name = files[i].getName();
                if (name.startsWith("ch-") && name.endsWith(".html")) {
                    names.add(name);
                }
            }
            Collections.sort(names);
        }
        return names;
    }

    public static Item mostRecent(List<Item> items) {
        if (items == null || items.isEmpty()) {
            return null;
        }
        Item best = null;
        for (int i = 0; i < items.size(); i++) {
            Item it = items.get(i);
            long t = it.state != null ? it.state.lastRead : 0L;
            if (best == null || t > (best.state != null ? best.state.lastRead : 0L)) {
                best = it;
            }
        }
        if (best != null && best.state != null && best.state.lastRead > 0L) {
            return best;
        }
        return null;
    }

    public static void sortByTitle(List<Item> items) {
        Collections.sort(items, new Comparator<Item>() {
            public int compare(Item a, Item b) {
                String ta = a.title != null ? a.title : "";
                String tb = b.title != null ? b.title : "";
                return ta.compareToIgnoreCase(tb);
            }
        });
    }

    /** Most recently read first; never-opened items last (A–Z). */
    public static void sortByRecent(List<Item> items) {
        Collections.sort(items, new Comparator<Item>() {
            public int compare(Item a, Item b) {
                long ta = a.lastReadTime();
                long tb = b.lastReadTime();
                if (ta != tb) {
                    return ta > tb ? -1 : 1;
                }
                String sa = a.title != null ? a.title : "";
                String sb = b.title != null ? b.title : "";
                return sa.compareToIgnoreCase(sb);
            }
        });
    }

    /** Up to `limit` items with lastRead > 0, newest first (excludes `exceptDir` if set). */
    public static List<Item> recentItems(List<Item> items, File exceptDir, int limit) {
        List<Item> copy = new ArrayList<Item>();
        if (items != null) {
            copy.addAll(items);
        }
        sortByRecent(copy);
        List<Item> out = new ArrayList<Item>();
        for (int i = 0; i < copy.size() && out.size() < limit; i++) {
            Item it = copy.get(i);
            if (it.lastReadTime() <= 0L) {
                continue;
            }
            if (exceptDir != null && it.dir != null && exceptDir.equals(it.dir)) {
                continue;
            }
            out.add(it);
        }
        return out;
    }

    /**
     * Remove a Library item from internal + media roots and rewrite index.json.
     * Does not touch vault notes on the PC.
     */
    public static boolean removeItem(Context ctx, Item item) {
        if (item == null) {
            return false;
        }
        String folder = item.folder != null && item.folder.length() > 0
                ? item.folder
                : (item.id != null ? item.id : null);
        if (folder == null || folder.length() == 0) {
            return false;
        }
        boolean removed = false;
        File[] roots = new File[] {
            KulaPaths.internalLibraryRoot(ctx),
            KulaPaths.mediaLibraryRoot(),
        };
        for (int i = 0; i < roots.length; i++) {
            File root = roots[i];
            if (root == null || !root.isDirectory()) {
                continue;
            }
            File dir = KulaPaths.itemDir(root, folder);
            if (dir.isDirectory()) {
                if (deleteTree(dir)) {
                    removed = true;
                }
            }
            if (stripFromIndex(root, folder, item.id)) {
                removed = true;
            }
        }
        return removed;
    }

    private static boolean stripFromIndex(File root, String folder, String id) {
        File indexFile = KulaPaths.indexFile(root);
        if (!indexFile.isFile()) {
            return false;
        }
        try {
            JSONObject o = new JSONObject(ReadingState.readAll(indexFile));
            JSONArray arr = o.optJSONArray("items");
            if (arr == null) {
                return false;
            }
            JSONArray next = new JSONArray();
            boolean changed = false;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.optJSONObject(i);
                if (it == null) {
                    continue;
                }
                String fid = it.optString("id", "");
                String ff = it.optString("folder", fid);
                if ((id != null && id.length() > 0 && fid.equals(id))
                        || ff.equals(folder)
                        || fid.equals(folder)) {
                    changed = true;
                    continue;
                }
                next.put(it);
            }
            if (!changed) {
                return false;
            }
            o.put("items", next);
            o.put("updated", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'")
                    .format(new java.util.Date()));
            ReadingState.writeAll(indexFile, o.toString(2));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean deleteTree(File dir) {
        if (dir == null || !dir.exists()) {
            return false;
        }
        if (dir.isDirectory()) {
            File[] kids = dir.listFiles();
            if (kids != null) {
                for (int i = 0; i < kids.length; i++) {
                    deleteTree(kids[i]);
                }
            }
        }
        return dir.delete();
    }

    public static List<String> chapterTitles(File dir) {
        List<String> titles = new ArrayList<String>();
        File meta = KulaPaths.metaFile(dir);
        if (meta.isFile()) {
            try {
                JSONObject o = new JSONObject(ReadingState.readAll(meta));
                JSONArray chapters = o.optJSONArray("chapters");
                if (chapters != null) {
                    for (int i = 0; i < chapters.length(); i++) {
                        JSONObject ch = chapters.optJSONObject(i);
                        if (ch != null) {
                            String t = ch.optString("title", "");
                            if (t.length() == 0) {
                                t = "Chapter " + (i + 1);
                            }
                            titles.add(t);
                        }
                    }
                    if (!titles.isEmpty()) {
                        return titles;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        List<String> files = chapterFiles(dir);
        for (int i = 0; i < files.size(); i++) {
            titles.add("Chapter " + (i + 1));
        }
        return titles;
    }
}
