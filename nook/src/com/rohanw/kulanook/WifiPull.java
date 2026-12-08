package com.rohanw.kulanook;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;

/**
 * Phase 2: pull Library bundles from Kula's LAN HTTP server over plain HTTP + pairing token.
 */
public final class WifiPull {
    public interface Progress {
        void onProgress(String message);
    }

    public static final class Result {
        public int downloaded;
        public int skipped;
        public int total;
        public String error;
        public String baseUrl;
        /** True only when the server could not be reached at all (not for HTTP/auth errors). */
        public boolean unreachable;
    }

    private WifiPull() {}

    /** Normalize host/URL input into http://host:port with no trailing slash. */
    public static String normalizeBase(String hostOrUrl, int defaultPort) {
        String s = hostOrUrl == null ? "" : hostOrUrl.trim();
        if (s.length() == 0) {
            return "";
        }
        if (!s.startsWith("http://") && !s.startsWith("https://")) {
            s = "http://" + s;
        }
        // Nook TLS is too old for HTTPS — force HTTP.
        if (s.startsWith("https://")) {
            s = "http://" + s.substring("https://".length());
        }
        while (s.endsWith("/")) {
            s = s.substring(0, s.length() - 1);
        }
        try {
            URL u = new URL(s);
            String host = u.getHost();
            if (host == null || host.length() == 0) {
                return "";
            }
            int port = u.getPort();
            if (port < 0) {
                port = defaultPort;
            }
            return "http://" + host + ":" + port;
        } catch (Exception e) {
            return "";
        }
    }

    public static Result pull(String baseUrl, String token, File libraryRoot, Progress progress) {
        Result result = new Result();
        result.baseUrl = baseUrl;
        if (baseUrl == null || baseUrl.length() == 0) {
            result.error = "Enter the PC address from Kula (e.g. 10.0.0.32).";
            return result;
        }
        if (token == null || token.trim().length() == 0) {
            result.error = "Enter the pairing code shown in Kula.";
            return result;
        }
        if (libraryRoot == null) {
            result.error = "No Library folder.";
            return result;
        }
        if (!libraryRoot.exists()) {
            libraryRoot.mkdirs();
        }

        String tok = token.trim();
        try {
            if (progress != null) {
                progress.onProgress("Asking Kula for the list…");
            }
            String indexJson = getString(baseUrl + "/index.json", tok);
            JSONObject index = new JSONObject(indexJson);
            JSONArray arr = index.optJSONArray("items");
            if (arr == null) {
                arr = new JSONArray();
            }
            result.total = arr.length();

            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.optJSONObject(i);
                if (it == null) {
                    continue;
                }
                String folder = it.optString("folder", it.optString("id", ""));
                String title = it.optString("title", folder);
                String hash = it.optString("hash", "");
                if (!isSafeName(folder)) {
                    continue;
                }
                File itemDir = KulaPaths.itemDir(libraryRoot, folder);
                if (hash.length() > 0 && sameHash(itemDir, hash)) {
                    result.skipped++;
                    continue;
                }
                if (progress != null) {
                    progress.onProgress("Downloading " + title + "…");
                }
                downloadItem(baseUrl, tok, folder, itemDir);
                result.downloaded++;
            }

            // Write index last so a half-pull does not advertise missing folders.
            ReadingState.writeAll(KulaPaths.indexFile(libraryRoot), index.toString());
            if (progress != null) {
                progress.onProgress("Done.");
            }
        } catch (Exception e) {
            result.error = e.getMessage() != null ? e.getMessage() : e.toString();
            result.unreachable = e instanceof java.io.IOException;
        }
        return result;
    }

    /** Tell Kula which items this Nook now holds, so the PC can show a real delivery check. */
    public static void ack(String baseUrl, String token, File libraryRoot) {
        try {
            JSONObject index = new JSONObject(ReadingState.readAll(KulaPaths.indexFile(libraryRoot)));
            JSONArray arr = index.optJSONArray("items");
            StringBuilder ids = new StringBuilder();
            for (int i = 0; arr != null && i < arr.length(); i++) {
                JSONObject it = arr.optJSONObject(i);
                if (it == null) {
                    continue;
                }
                String folder = it.optString("folder", it.optString("id", ""));
                if (!isSafeName(folder)) {
                    continue;
                }
                if (ids.length() > 0) {
                    ids.append(',');
                }
                ids.append(folder);
            }
            getBytes(baseUrl + "/ack?have=" + enc(ids.toString()), token);
        } catch (Exception ignored) {
            // Best effort: the pull itself already succeeded.
        }
    }

    private static boolean sameHash(File itemDir, String hash) {
        File meta = KulaPaths.metaFile(itemDir);
        if (!meta.isFile()) {
            return false;
        }
        try {
            JSONObject o = new JSONObject(ReadingState.readAll(meta));
            String h = o.optString("contentHash", o.optString("hash", ""));
            return h.length() > 0 && h.equals(hash);
        } catch (Exception e) {
            return false;
        }
    }

    private static void downloadItem(String baseUrl, String token, String folder, File itemDir)
            throws Exception {
        if (!itemDir.exists()) {
            itemDir.mkdirs();
        }
        String listJson = getString(baseUrl + "/" + enc(folder) + "/list.json", token);
        JSONObject list = new JSONObject(listJson);
        JSONArray files = list.optJSONArray("files");
        List<String> names = new ArrayList<String>();
        if (files != null) {
            for (int i = 0; i < files.length(); i++) {
                String name = files.optString(i, "");
                // Never trust server-supplied names: no separators or ".." (path traversal).
                if (isSafeName(name)) {
                    names.add(name);
                }
            }
        }
        if (names.isEmpty()) {
            names.add("meta.json");
        }
        for (int i = 0; i < names.size(); i++) {
            String name = names.get(i);
            if (name.equals("state.json")) {
                continue;
            }
            byte[] data = getBytes(baseUrl + "/" + enc(folder) + "/" + enc(name), token);
            File out = new File(itemDir, name);
            FileOutputStream fos = new FileOutputStream(out);
            try {
                fos.write(data);
            } finally {
                fos.close();
            }
        }
    }

    /** A single plain file/folder name: no path separators, no "." / "..", no odd characters. */
    private static boolean isSafeName(String name) {
        return name != null && name.length() > 0 && name.length() <= 128
                && !name.equals(".") && !name.equals("..")
                && name.matches("[A-Za-z0-9._-]+");
    }

    private static String enc(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return s;
        }
    }

    private static String getString(String url, String token) throws Exception {
        return new String(getBytes(url, token), "UTF-8");
    }

    private static byte[] getBytes(String urlStr, String token) throws Exception {
        HttpURLConnection conn = null;
        InputStream in = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(90000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "*/*");
            int code = conn.getResponseCode();
            if (code == 401) {
                throw new Exception("Wrong pairing code.");
            }
            if (code < 200 || code >= 300) {
                throw new Exception("Kula returned HTTP " + code + " for " + url.getPath());
            }
            in = conn.getInputStream();
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) {
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (Exception ignored) {
                }
            }
            if (conn != null) {
                conn.disconnect();
            }
        }
    }
}
