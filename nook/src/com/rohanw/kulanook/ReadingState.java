package com.rohanw.kulanook;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;

/** Per-item resume: chapter index + scroll offset + last-read time. */
public final class ReadingState {
    public int chapter;
    public int offset;
    /** 0..1 position inside the chapter; survives font-size changes. */
    public float pos;
    public long lastRead;

    public ReadingState() {
        this.chapter = 0;
        this.offset = 0;
        this.pos = -1f;
        this.lastRead = 0L;
    }

    public static ReadingState load(File stateFile) {
        ReadingState s = new ReadingState();
        if (stateFile == null || !stateFile.isFile()) {
            return s;
        }
        try {
            String json = readAll(stateFile);
            JSONObject o = new JSONObject(json);
            s.chapter = o.optInt("chapter", 0);
            s.offset = o.optInt("offset", 0);
            s.pos = (float) o.optDouble("pos", -1.0);
            s.lastRead = o.optLong("lastRead", 0L);
        } catch (Exception ignored) {
            // keep defaults
        }
        return s;
    }

    public void save(File stateFile) {
        if (stateFile == null) {
            return;
        }
        try {
            JSONObject o = new JSONObject();
            o.put("chapter", chapter);
            o.put("offset", offset);
            o.put("pos", (double) pos);
            o.put("lastRead", lastRead > 0L ? lastRead : System.currentTimeMillis());
            writeAll(stateFile, o.toString());
        } catch (Exception ignored) {
            // best-effort on e-ink
        }
    }

    static String readAll(File file) throws Exception {
        StringBuilder sb = new StringBuilder();
        BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(file), "UTF-8"));
        try {
            String line;
            while ((line = r.readLine()) != null) {
                sb.append(line).append('\n');
            }
        } finally {
            r.close();
        }
        return sb.toString();
    }

    static void writeAll(File file, String text) throws Exception {
        File parent = file.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        OutputStreamWriter w = new OutputStreamWriter(new FileOutputStream(file), "UTF-8");
        try {
            w.write(text);
        } finally {
            w.close();
        }
    }
}
