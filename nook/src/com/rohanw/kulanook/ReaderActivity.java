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
import android.widget.TextView;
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
import java.util.regex.Matcher;

/**
 * Reader: chapter HTML in a WebView.
 * Side taps / hardware keys page within the chapter (viewport), then change chapter.
 * kula-note: / kula-ch: links jump inside the sent pack.
 * Keep the screen on while reading so the Nook doesn't drop into its screensaver.
 */
public class ReaderActivity extends Activity {
    private PagerWebView web;
    private View chrome;
    private TextView footer;
    private boolean pageReady;
    /** Bumped on every loadChapter so stale delayed settle callbacks can be ignored. */
    private int loadGeneration;
    private float pendingPos;
    private int pendingOffset;
    private boolean pendingEnd;
    /** Where we were before following a link: {chapter, position in permille}. */
    private final List<int[]> history = new ArrayList<int[]>();
    private final List<Integer> noteStartIdx = new ArrayList<Integer>();
    private final List<String> noteStartTitle = new ArrayList<String>();
    private File itemDir;
    private File libraryRoot;
    private final List<String> chapters = new ArrayList<String>();
    private final List<String> chapterTitles = new ArrayList<String>();
    /** note id → first chapter index within this pack. */
    private final Map<String, Integer> noteStarts = new HashMap<String, Integer>();
    private int chapterIndex;
    private ReadingState state;
    private ReaderPrefs prefs;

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
        web = (PagerWebView) findViewById(R.id.webview);
        footer = (TextView) findViewById(R.id.footer);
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
            public void onPageFinished(WebView view, String url) {
                // Layout is final only now: restore the position, then allow page turns.
                final int gen = loadGeneration;
                web.postDelayed(new Runnable() {
                    public void run() {
                        if (gen == loadGeneration && !pageReady) {
                            settlePage();
                        }
                    }
                }, 120);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null) {
                    return true;
                }
                web.cancelPendingTap();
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

        web.setListener(new PagerWebView.Listener() {
            public void onSwipe(int direction) {
                hideChrome();
                goPage(direction);
            }

            public void onLongPress() {
                showChrome();
            }

            public void onTap(float x, float width) {
                if (chrome.getVisibility() == View.VISIBLE) {
                    hideChrome();
                } else if (x < width * 0.25f) {
                    goPage(-1);
                } else if (x > width * 0.75f) {
                    goPage(1);
                } else {
                    showChrome();
                }
            }
        });
        findViewById(R.id.btn_library).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                saveState();
                finish();
            }
        });
        findViewById(R.id.btn_close).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                hideChrome();
            }
        });
        findViewById(R.id.btn_back).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (!goBack()) {
                    Toast.makeText(ReaderActivity.this, R.string.back_empty, Toast.LENGTH_SHORT).show();
                }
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
        findViewById(R.id.btn_smaller).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                prefs.fontSize = ReaderPrefs.clampFont(prefs.fontSize - 2);
                textChanged();
            }
        });
        findViewById(R.id.btn_larger).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                prefs.fontSize = ReaderPrefs.clampFont(prefs.fontSize + 2);
                textChanged();
            }
        });
        findViewById(R.id.btn_font).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                prefs.fontFamily = prefs.fontFamily == ReaderPrefs.FONT_SERIF
                        ? ReaderPrefs.FONT_SANS : ReaderPrefs.FONT_SERIF;
                textChanged();
            }
        });
        findViewById(R.id.btn_margins).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                prefs.margin = (prefs.margin + 1) % 4;
                textChanged();
            }
        });
        findViewById(R.id.btn_spacing).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                prefs.lineSpacing = (prefs.lineSpacing + 1) % 3;
                textChanged();
            }
        });
        refreshTextButtons();

        loadChapter(state.pos >= 0f ? state.pos : -1f, false, state.offset);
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
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (chrome.getVisibility() == View.VISIBLE) {
                hideChrome();
                return true;
            }
            if (goBack()) {
                return true;
            }
            return super.onKeyDown(keyCode, event);
        }
        // PAGE_UP/DOWN constants are API 9+; use literals so we still compile for API 7.
        int dir = 0;
        if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT
                || keyCode == KeyEvent.KEYCODE_DPAD_UP
                || keyCode == 92 /* KEYCODE_PAGE_UP */
                || keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
            dir = -1;
        } else if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT
                || keyCode == KeyEvent.KEYCODE_DPAD_DOWN
                || keyCode == 93 /* KEYCODE_PAGE_DOWN */
                || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_ENTER) {
            // The hardware "next" button always turns the page. Options open from a
            // center tap on the page or the MENU key.
            dir = 1;
        }
        if (dir != 0) {
            if (event.getRepeatCount() == 0) {
                hideChrome();
                goPage(dir);
            }
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    private void toggleChrome() {
        if (chrome.getVisibility() == View.VISIBLE) {
            hideChrome();
        } else {
            showChrome();
        }
    }

    private void showChrome() {
        refreshTextButtons();
        chrome.setVisibility(View.VISIBLE);
    }

    private void hideChrome() {
        chrome.setVisibility(View.GONE);
    }

    private void refreshTextButtons() {
        ((android.widget.Button) findViewById(R.id.btn_font)).setText(prefs.fontFamilyLabel());
        ((android.widget.Button) findViewById(R.id.btn_margins)).setText("Margins: " + prefs.marginLabel());
        ((android.widget.Button) findViewById(R.id.btn_spacing)).setText("Lines: " + prefs.spacingLabel());
        updateFooter();
    }

    /** Font/margin/spacing changed: save, then re-lay out the same spot in the chapter. */
    private void textChanged() {
        prefs.save(KulaPaths.prefsFile(libraryRoot));
        refreshTextButtons();
        loadChapter(currentPos(), false, -1);
    }

    private int pageStep() {
        int viewH = web.getHeight();
        return Math.max(1, viewH - Math.max(24, viewH / 14));
    }

    private float currentPos() {
        int max = web.maxScrollY();
        if (max <= 0) {
            return 0f;
        }
        float p = web.getScrollY() / (float) max;
        return p < 0f ? 0f : (p > 1f ? 1f : p);
    }

    /** After the page has laid out: jump to the pending spot and unlock page turns. */
    private void settlePage() {
        int max = web.maxScrollY();
        if (pendingEnd) {
            web.scrollTo(0, max);
        } else if (pendingPos >= 0f) {
            web.scrollTo(0, Math.round(Math.min(1f, pendingPos) * max));
        } else {
            web.scrollTo(0, Math.max(0, Math.min(max, pendingOffset)));
        }
        pendingEnd = false;
        pendingOffset = 0;
        pendingPos = 0f;
        pageReady = true;
        updateFooter();
    }

    /**
     * Scroll one page inside the chapter; past either end, continue into the neighbouring
     * chapter (which for a note with linked notes means the next section of the whole pack).
     */
    private void goPage(int delta) {
        if (web == null || !pageReady || web.getHeight() <= 0) {
            return;
        }
        int max = web.maxScrollY();
        int y = web.getScrollY();
        int step = pageStep();
        if (delta > 0) {
            if (y < max - 4) {
                web.scrollTo(0, Math.min(max, y + step));
                afterTurn();
                return;
            }
            goChapter(1);
        } else {
            if (y > 4) {
                web.scrollTo(0, Math.max(0, y - step));
                afterTurn();
                return;
            }
            goChapter(-1);
        }
    }

    private void afterTurn() {
        saveState();
        updateFooter();
    }

    private void goChapter(int delta) {
        int next = chapterIndex + delta;
        if (next < 0 || next >= chapters.size()) {
            Toast.makeText(this, delta > 0 ? R.string.end_of_item : R.string.start_of_item,
                    Toast.LENGTH_SHORT).show();
            return;
        }
        chapterIndex = next;
        // Going back lands on the last page of the previous chapter, like turning a book page back.
        loadChapter(delta < 0 ? 1f : 0f, delta < 0, -1);
        saveState();
    }

    private void pushHistory() {
        history.add(new int[] {chapterIndex, Math.round(currentPos() * 1000f)});
        while (history.size() > 30) {
            history.remove(0);
        }
    }

    private boolean goBack() {
        if (history.isEmpty()) {
            return false;
        }
        int[] h = history.remove(history.size() - 1);
        chapterIndex = Math.max(0, Math.min(chapters.size() - 1, h[0]));
        loadChapter(h[1] / 1000f, false, -1);
        saveState();
        return true;
    }

    private void jumpTo(int chapter) {
        if (chapter < 0 || chapter >= chapters.size()) {
            return;
        }
        pushHistory();
        chapterIndex = chapter;
        loadChapter(0f, false, -1);
        saveState();
    }

    private String currentNoteTitle() {
        String t = null;
        for (int i = 0; i < noteStartIdx.size(); i++) {
            if (noteStartIdx.get(i).intValue() <= chapterIndex) {
                t = noteStartTitle.get(i);
            }
        }
        if (t == null || t.length() == 0) {
            t = chapterIndex < chapterTitles.size() ? chapterTitles.get(chapterIndex) : "";
        }
        return t;
    }

    private void updateFooter() {
        if (footer == null || chapters.isEmpty()) {
            return;
        }
        int step = pageStep();
        int max = web.maxScrollY();
        int pages = max <= 0 ? 1 : (max + step - 1) / step + 1;
        int page = max <= 0 ? 1
                : (web.getScrollY() >= max - 4 ? pages
                : Math.min(pages, Math.round(web.getScrollY() / (float) step) + 1));
        footer.setText(currentNoteTitle() + "   ·   section " + (chapterIndex + 1) + "/" + chapters.size()
                + "   ·   page " + page + "/" + pages + "   ·   text " + prefs.fontSize);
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
        jumpTo(idx.intValue());
    }

    private void jumpToChapterNumber(String raw) {
        try {
            int n = Integer.parseInt(raw.trim());
            // 1-based chapter numbers in kula-ch:NNN
            int idx = n - 1;
            if (idx < 0 || idx >= chapters.size()) {
                return;
            }
            jumpTo(idx);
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
            org.json.JSONArray notes = o.optJSONArray("notes");
            noteStartIdx.clear();
            noteStartTitle.clear();
            if (notes != null) {
                for (int i = 0; i < notes.length(); i++) {
                    JSONObject n = notes.optJSONObject(i);
                    if (n != null) {
                        noteStartIdx.add(Integer.valueOf(n.optInt("start", 0)));
                        noteStartTitle.add(n.optString("title", ""));
                    }
                }
            }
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
            if (!(name.startsWith("diag-") || name.startsWith("img-")) || !name.endsWith(".png")) {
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

    /**
     * @param pos 0..1 spot inside the chapter (negative = use rawOffset / top)
     * @param toEnd land on the last page
     */
    private void loadChapter(float pos, boolean toEnd, int rawOffset) {
        if (chapters.isEmpty()) {
            return;
        }
        pageReady = false;
        loadGeneration++;
        pendingEnd = toEnd;
        pendingPos = pos;
        pendingOffset = rawOffset;
        File htmlFile = new File(itemDir, chapters.get(chapterIndex));
        try {
            if (!htmlFile.isFile()) {
                Toast.makeText(this, R.string.cant_open_item, Toast.LENGTH_SHORT).show();
                pageReady = true;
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
        updateFooter();
    }

    private String applyPrefsToHtml(String html) {
        int m = prefs.marginPx();
        int fs = prefs.fontSize;
        String family = prefs.fontFamilyCss();
        String bodyStyle = "body{margin:" + m + "px;font-family:" + family + ";font-size:" + fs
                + "px;line-height:" + prefs.lineHeightCss() + ";color:#000;background:#fff;}";
        String extra = "h1{font-size:1.35em;font-weight:bold;margin:0.9em 0 0.45em;border-bottom:2px solid #000;padding-bottom:0.2em;}"
                + "h2{font-size:1.2em;font-weight:bold;margin:0.85em 0 0.4em;}"
                + "h3{font-size:1.05em;font-weight:bold;margin:0.75em 0 0.35em;}"
                + "h4,h5,h6{font-size:1em;font-weight:bold;margin:0.7em 0 0.3em;}"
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
            return html.replaceFirst("(?s)<style>.*?</style>",
                    Matcher.quoteReplacement("<style>" + bodyStyle + extra + "</style>"));
        }
        int head = html.indexOf("<head>");
        if (head >= 0) {
            return html.substring(0, head + 6) + "<style>" + bodyStyle + extra + "</style>" + html.substring(head + 6);
        }
        return "<html><head><style>" + bodyStyle + extra + "</style></head><body>" + html + "</body></html>";
    }

    private void showGoToDialog() {
        if (chapterTitles.isEmpty()) {
            return;
        }
        // Linked notes get a header row so you can jump to a whole note or into its sections.
        final List<String> labels = new ArrayList<String>();
        final List<Integer> targets = new ArrayList<Integer>();
        for (int i = 0; i < chapterTitles.size(); i++) {
            int n = noteStartIdx.indexOf(Integer.valueOf(i));
            if (n >= 0 && noteStartIdx.size() > 1) {
                labels.add("■ " + noteStartTitle.get(n));
                targets.add(Integer.valueOf(i));
            }
            labels.add((noteStartIdx.size() > 1 ? "    " : "") + (i + 1) + ". " + chapterTitles.get(i));
            targets.add(Integer.valueOf(i));
        }
        new AlertDialog.Builder(this)
                .setTitle(R.string.go_to_title)
                .setItems(labels.toArray(new String[labels.size()]), new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        int target = targets.get(which).intValue();
                        if (target != chapterIndex) {
                            jumpTo(target);
                        }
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
        if (web != null && pageReady) {
            state.offset = web.getScrollY();
            state.pos = currentPos();
        } else {
            // Chapter still loading: save where we're about to land, not the old chapter's scroll.
            state.pos = pendingEnd ? 1f : pendingPos;
            state.offset = pendingOffset > 0 ? pendingOffset : 0;
        }
        state.lastRead = System.currentTimeMillis();
        state.save(KulaPaths.stateFile(itemDir));
    }
}
