package com.rohanw.kulanook;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/**
 * Reader: chapter HTML in a WebView.
 * Side taps / hardware keys page within the chapter (viewport), then change chapter.
 * kula-note: / kula-ch: links jump inside the sent pack.
 * Keep the screen on while reading so the Nook doesn't drop into its screensaver.
 */
public class ReaderActivity extends Activity {
    private WebView web;
    private View chrome;
    private File itemDir;
    private File libraryRoot;
    private final List<String> chapters = new ArrayList<String>();
    private final List<String> chapterTitles = new ArrayList<String>();
    /** note id → first chapter index within this pack. */
    private final Map<String, Integer> noteStarts = new HashMap<String, Integer>();
    private int chapterIndex;
    private ReadingState state;
    private ReaderPrefs prefs;
    private int turnsSinceRefresh;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // API-7 WebView opens databases/webview.db on init. After ADB library
        // pushes that folder is often missing → SQLiteException kills the app.
        ensureWebViewDirs();
        // Without this the Nook's short idle timeout kicks the system/TRMNL
        // screensaver mid-read and looks like the page is "closing down".
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_reader);
        web = (WebView) findViewById(R.id.webview);
        chrome = findViewById(R.id.chrome);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(false);
        settings.setBuiltInZoomControls(false);
        settings.setSupportZoom(false);
        // Lock layout so page loads don't reflow wider/narrower (black-bar look).
        try {
            settings.setLoadWithOverviewMode(false);
            settings.setUseWideViewPort(false);
            settings.setDefaultZoom(WebSettings.ZoomDensity.FAR);
        } catch (Exception ignored) {
        }
        web.setBackgroundColor(0xFFFFFFFF);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null) {
                    return true;
                }
                if (url.startsWith("kula-note:")) {
                    jumpToNote(url.substring("kula-note:".length()).trim());
                    return true;
                }
                if (url.startsWith("kula-ch:")) {
                    jumpToChapterNumber(url.substring("kula-ch:".length()).trim());
                    return true;
                }
                // Block external / file navigation — stay in the pack.
                return true;
            }
        });

        libraryRoot = KulaPaths.libraryRoot(this);
        prefs = ReaderPrefs.load(KulaPaths.prefsFile(libraryRoot));
        settings.setDefaultFontSize(prefs.fontSize);
        settings.setDefaultFixedFontSize(prefs.fontSize);

        String path = getIntent().getStringExtra(LibraryActivity.EXTRA_ITEM_DIR);
        itemDir = path != null ? new File(path) : null;
        if (itemDir == null || !itemDir.isDirectory()) {
            finish();
            return;
        }

        chapters.clear();
        chapters.addAll(BundleIndex.chapterFiles(itemDir));
        chapterTitles.clear();
        chapterTitles.addAll(BundleIndex.chapterTitles(itemDir));
        loadNoteStarts();
        if (chapters.isEmpty()) {
            Toast.makeText(this, R.string.no_chapters, Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        state = ReadingState.load(KulaPaths.stateFile(itemDir));
        chapterIndex = state.chapter;
        if (chapterIndex < 0) {
            chapterIndex = 0;
        }
        if (chapterIndex >= chapters.size()) {
            chapterIndex = chapters.size() - 1;
        }

        findViewById(R.id.zone_prev).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                hideChrome();
                goPage(-1);
            }
        });
        findViewById(R.id.zone_next).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                hideChrome();
                goPage(1);
            }
        });
        findViewById(R.id.zone_menu).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                toggleChrome();
            }
        });
        findViewById(R.id.btn_library).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                saveState();
                finish();
            }
        });
        findViewById(R.id.btn_text).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                hideChrome();
                showTextDialog();
            }
        });
        findViewById(R.id.btn_go_to).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                hideChrome();
                showGoToDialog();
            }
        });
        findViewById(R.id.btn_jump).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                hideChrome();
                showJumpDialog();
            }
        });

        loadChapter(true);
    }

    @Override
    protected void onPause() {
        saveState();
        super.onPause();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_MENU) {
            toggleChrome();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_BACK && chrome.getVisibility() == View.VISIBLE) {
            hideChrome();
            return true;
        }
        // PAGE_UP/DOWN constants are API 9+; use literals so we still compile for API 7.
        if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT
                || keyCode == 92 /* KEYCODE_PAGE_UP */
                || keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
            hideChrome();
            goPage(-1);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT
                || keyCode == 93 /* KEYCODE_PAGE_DOWN */
                || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_ENTER) {
            if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
                toggleChrome();
                return true;
            }
            hideChrome();
            goPage(1);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    private void toggleChrome() {
        if (chrome.getVisibility() == View.VISIBLE) {
            hideChrome();
        } else {
            chrome.setVisibility(View.VISIBLE);
        }
    }

    private void hideChrome() {
        chrome.setVisibility(View.GONE);
    }

    /**
     * Scroll one viewport inside the current chapter; at the ends, change chapter.
     */
    private void goPage(int delta) {
        if (web == null) {
            goChapter(delta);
            return;
        }
        int viewH = web.getHeight();
        if (viewH <= 0) {
            goChapter(delta);
            return;
        }
        // Content height is CSS px; scale to device pixels on API 7 WebView.
        float scale = 1f;
        try {
            scale = web.getScale();
        } catch (Exception ignored) {
        }
        if (scale <= 0f) {
            scale = 1f;
        }
        int contentH = (int) (web.getContentHeight() * scale);
        int maxScroll = Math.max(0, contentH - viewH);
        int y = web.getScrollY();
        int step = Math.max(viewH - 24, viewH * 9 / 10);
        if (delta > 0) {
            if (y + 8 < maxScroll) {
                int next = Math.min(maxScroll, y + step);
                web.scrollTo(0, next);
                saveState();
                return;
            }
            goChapter(1);
        } else {
            if (y > 8) {
                int next = Math.max(0, y - step);
                web.scrollTo(0, next);
                saveState();
                return;
            }
            goChapter(-1);
        }
    }

    private void goChapter(int delta) {
        int next = chapterIndex + delta;
        if (next < 0 || next >= chapters.size()) {
            return;
        }
        chapterIndex = next;
        // loadChapter already redraws; do not flash visibility (looks like screensaver).
        turnsSinceRefresh += 1;
        if (turnsSinceRefresh >= prefs.refreshEvery) {
            turnsSinceRefresh = 0;
        }
        loadChapter(false);
        saveState();
    }

    private void jumpToNote(String noteId) {
        if (noteId == null || noteId.length() == 0) {
            return;
        }
        Integer idx = noteStarts.get(noteId);
        if (idx == null) {
            // Try without punctuation / case
            idx = noteStarts.get(noteId.toLowerCase());
        }
        if (idx == null || idx.intValue() < 0 || idx.intValue() >= chapters.size()) {
            Toast.makeText(this, R.string.link_not_in_pack, Toast.LENGTH_SHORT).show();
            return;
        }
        chapterIndex = idx.intValue();
        turnsSinceRefresh = 0;
        loadChapter(false);
        saveState();
    }

    private void jumpToChapterNumber(String raw) {
        try {
            int n = Integer.parseInt(raw.trim());
            // 1-based chapter numbers in kula-ch:NNN
            int idx = n - 1;
            if (idx < 0 || idx >= chapters.size()) {
                return;
            }
            chapterIndex = idx;
            turnsSinceRefresh = 0;
            loadChapter(false);
            saveState();
        } catch (Exception ignored) {
        }
    }

    private void loadNoteStarts() {
        noteStarts.clear();
        File meta = KulaPaths.metaFile(itemDir);
        if (!meta.isFile()) {
            return;
        }
        try {
            JSONObject o = new JSONObject(ReadingState.readAll(meta));
            JSONObject ids = o.optJSONObject("noteIds");
            if (ids == null) {
                return;
            }
            Iterator keys = ids.keys();
            while (keys.hasNext()) {
                String key = String.valueOf(keys.next());
                int ch = ids.optInt(key, -1);
                if (ch >= 0) {
                    noteStarts.put(key, Integer.valueOf(ch));
                    noteStarts.put(key.toLowerCase(), Integer.valueOf(ch));
                }
            }
        } catch (Exception ignored) {
        }
    }

    /** Create the dirs WebView expects before the first WebView is inflated. */
    private void ensureWebViewDirs() {
        try {
            File data = new File(getApplicationInfo().dataDir);
            File databases = new File(data, "databases");
            if (!databases.exists()) {
                databases.mkdirs();
            }
            File cache = getCacheDir();
            if (cache != null && !cache.exists()) {
                cache.mkdirs();
            }
        } catch (Exception ignored) {
            // WebView may still fail; better than crashing before we try.
        }
    }

    /** Copy diag-*.png (and any other sibling assets) next to chapter.html in cache. */
    private void copyAssetsBesideChapter(File cacheDir) {
        if (itemDir == null || cacheDir == null) {
            return;
        }
        File[] files = itemDir.listFiles();
        if (files == null) {
            return;
        }
        for (int i = 0; i < files.length; i++) {
            File f = files[i];
            if (f == null || !f.isFile()) {
                continue;
            }
            String name = f.getName();
            if (!name.startsWith("diag-") || !name.endsWith(".png")) {
                continue;
            }
            File dest = new File(cacheDir, name);
            try {
                copyFile(f, dest);
            } catch (Exception ignored) {
            }
        }
    }

    private static void copyFile(File src, File dst) throws Exception {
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
    }

    private void loadChapter(boolean restoreScroll) {
        if (chapters.isEmpty()) {
            return;
        }
        File htmlFile = new File(itemDir, chapters.get(chapterIndex));
        final int offset = restoreScroll && state != null ? state.offset : 0;
        try {
            if (!htmlFile.isFile()) {
                Toast.makeText(this, R.string.cant_open_item, Toast.LENGTH_SHORT).show();
                return;
            }
            String raw = ReadingState.readAll(htmlFile);
            String styled = applyPrefsToHtml(raw);
            web.getSettings().setDefaultFontSize(prefs.fontSize);
            web.getSettings().setDefaultFixedFontSize(prefs.fontSize);
            // Write to app cache (no spaces) — loadDataWithBaseURL + file:// under
            // "/media/My Files/…" is unreliable on the Nook’s API-7 WebView.
            File cacheDir = getCacheDir();
            File cache = new File(cacheDir, "chapter.html");
            copyAssetsBesideChapter(cacheDir);
            ReadingState.writeAll(cache, styled);
            web.loadUrl("file://" + cache.getAbsolutePath());
        } catch (Exception e) {
            Toast.makeText(this, R.string.cant_open_item, Toast.LENGTH_SHORT).show();
            try {
                web.loadUrl("file://" + htmlFile.getAbsolutePath().replace(" ", "%20"));
            } catch (Exception ignored) {
            }
        }
        if (offset > 0) {
            web.postDelayed(new Runnable() {
                public void run() {
                    web.scrollTo(0, offset);
                }
            }, 200);
        } else {
            web.scrollTo(0, 0);
        }
    }

    private String applyPrefsToHtml(String html) {
        int m = prefs.marginPx();
        int fs = prefs.fontSize;
        String family = prefs.fontFamilyCss();
        String bodyStyle = "body{margin:" + m + "px;font-family:" + family + ";font-size:" + fs
                + "px;line-height:1.5;color:#000;background:#fff;}";
        String extra = "h1{font-size:1.35em;font-weight:bold;margin:0.9em 0 0.45em;border-bottom:2px solid #000;padding-bottom:0.2em;}"
                + "h2{font-size:1.2em;font-weight:bold;margin:0.85em 0 0.4em;}"
                + "h3{font-size:1.05em;font-weight:bold;margin:0.75em 0 0.35em;}"
                + "p{margin:0 0 0.75em;} ul,ol{margin:0 0 0.75em 1.25em;} li{margin:0.25em 0;}"
                + "blockquote{margin:0.6em 0;padding:0.2em 0 0.2em 0.8em;border-left:3px solid #000;}"
                + "pre{margin:0.6em 0;padding:0.5em;border:1px solid #000;white-space:pre-wrap;font-family:monospace;font-size:0.9em;}"
                + "code{font-family:monospace;font-size:0.92em;}"
                + "hr{border:0;border-top:1px solid #000;margin:1em 0;}"
                + "table{border-collapse:collapse;margin:0.7em 0;width:100%;border:1px solid #000;}"
                + "th,td{border:1px solid #000;padding:0.35em 0.5em;text-align:left;vertical-align:top;}"
                + "th{font-weight:bold;}"
                + "img{max-width:100%;height:auto;display:block;margin:0.6em 0;}"
                + "a{color:#000;text-decoration:underline;}";
        if (html.indexOf("<style>") >= 0) {
            return html.replaceFirst("(?s)<style>.*?</style>", "<style>" + bodyStyle + extra + "</style>");
        }
        int head = html.indexOf("<head>");
        if (head >= 0) {
            return html.substring(0, head + 6) + "<style>" + bodyStyle + extra + "</style>" + html.substring(head + 6);
        }
        return "<html><head><style>" + bodyStyle + extra + "</style></head><body>" + html + "</body></html>";
    }

    private void showTextDialog() {
        final String[] lines = new String[] {
            "Size: " + prefs.fontSize + " · " + prefs.fontFamilyLabel() + " · margins " + prefs.marginLabel(),
            "Refresh every " + prefs.refreshEvery + " turns",
            getString(R.string.text_smaller),
            getString(R.string.text_larger),
            getString(R.string.text_font_serif),
            getString(R.string.text_font_sans),
            "Margins: Narrow",
            "Margins: Normal",
            "Margins: Wide",
            getString(R.string.text_refresh_more),
            getString(R.string.text_refresh_less),
        };
        new AlertDialog.Builder(this)
                .setTitle(R.string.text_title)
                .setItems(lines, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        if (which == 2) {
                            prefs.fontSize = ReaderPrefs.clampFont(prefs.fontSize - 2);
                        } else if (which == 3) {
                            prefs.fontSize = ReaderPrefs.clampFont(prefs.fontSize + 2);
                        } else if (which == 4) {
                            prefs.fontFamily = ReaderPrefs.FONT_SERIF;
                        } else if (which == 5) {
                            prefs.fontFamily = ReaderPrefs.FONT_SANS;
                        } else if (which == 6) {
                            prefs.margin = ReaderPrefs.MARGIN_NARROW;
                        } else if (which == 7) {
                            prefs.margin = ReaderPrefs.MARGIN_NORMAL;
                        } else if (which == 8) {
                            prefs.margin = ReaderPrefs.MARGIN_WIDE;
                        } else if (which == 9) {
                            prefs.refreshEvery = ReaderPrefs.clampRefresh(prefs.refreshEvery - 1);
                        } else if (which == 10) {
                            prefs.refreshEvery = ReaderPrefs.clampRefresh(prefs.refreshEvery + 1);
                        } else {
                            return;
                        }
                        prefs.save(KulaPaths.prefsFile(libraryRoot));
                        loadChapter(true);
                    }
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private void showGoToDialog() {
        if (chapterTitles.isEmpty()) {
            return;
        }
        final String[] labels = new String[chapterTitles.size()];
        for (int i = 0; i < chapterTitles.size(); i++) {
            labels[i] = (i + 1) + ". " + chapterTitles.get(i);
        }
        new AlertDialog.Builder(this)
                .setTitle(R.string.go_to_title)
                .setItems(labels, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        chapterIndex = which;
                        turnsSinceRefresh = 0;
                        loadChapter(false);
                        saveState();
                    }
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private void showJumpDialog() {
        List<BundleIndex.Item> all = BundleIndex.load(libraryRoot);
        final List<BundleIndex.Item> recent = BundleIndex.recentItems(all, itemDir, 8);
        if (recent.isEmpty()) {
            Toast.makeText(this, R.string.jump_empty, Toast.LENGTH_SHORT).show();
            return;
        }
        final String[] labels = new String[recent.size()];
        for (int i = 0; i < recent.size(); i++) {
            BundleIndex.Item it = recent.get(i);
            labels[i] = it.title + " (" + it.typeLabel() + ")";
        }
        new AlertDialog.Builder(this)
                .setTitle(R.string.jump_title)
                .setItems(labels, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        BundleIndex.Item target = recent.get(which);
                        saveState();
                        Intent intent = new Intent(ReaderActivity.this, ReaderActivity.class);
                        intent.putExtra(LibraryActivity.EXTRA_ITEM_DIR, target.dir.getAbsolutePath());
                        startActivity(intent);
                        finish();
                    }
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private void saveState() {
        if (itemDir == null) {
            return;
        }
        if (state == null) {
            state = new ReadingState();
        }
        state.chapter = chapterIndex;
        state.offset = web != null ? web.getScrollY() : 0;
        state.lastRead = System.currentTimeMillis();
        state.save(KulaPaths.stateFile(itemDir));
    }
}
