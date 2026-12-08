package com.rohanw.kulanook;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

import java.io.File;
import java.util.List;

/** Get new things: one-tap Wi‑Fi pull from Kula; USB re-scan as backup. */
public class GetThingsActivity extends Activity {
    private static final String PREFS = "kula_wifi";
    private static final String KEY_HOST = "host";
    private static final String KEY_LAST_AT = "last_pull_at";
    private static final String KEY_LAST_N = "last_pull_n";
    private static final String DEFAULT_HOST = "10.0.0.32";
    /** Random pairing token the PC writes to lan-token.txt in the library (pushed over USB/ADB). */
    private static final String TOKEN_FILE = "lan-token.txt";
    private static final int DEFAULT_PORT = 18765;

    private TextView status;
    private EditText hostField;
    private Button wifiBtn;
    private Button lookBtn;
    private Handler handler;
    private boolean pulling;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_get_things);
        handler = new Handler();
        status = (TextView) findViewById(R.id.status);
        hostField = (EditText) findViewById(R.id.wifi_host);
        wifiBtn = (Button) findViewById(R.id.btn_wifi);
        lookBtn = (Button) findViewById(R.id.btn_look);

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = prefs.getString(KEY_HOST, DEFAULT_HOST);
        if (saved == null || saved.length() == 0) {
            saved = DEFAULT_HOST;
        }
        hostField.setText(saved);
        showLastPull();

        wifiBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                connectWifi();
            }
        });
        lookBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                lookUsb();
            }
        });
        findViewById(R.id.btn_back).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                finish();
            }
        });
    }

    private void lookUsb() {
        if (pulling) {
            return;
        }
        pulling = true;
        lookBtn.setEnabled(false);
        wifiBtn.setEnabled(false);
        status.setText("Looking…");
        new Thread(new Runnable() {
            public void run() {
                final int ingested = KulaPaths.ingestMediaIntoInternal(GetThingsActivity.this);
                File root = KulaPaths.libraryRoot(GetThingsActivity.this);
                final int n = BundleIndex.load(root).size();
                handler.post(new Runnable() {
                    public void run() {
                        pulling = false;
                        lookBtn.setEnabled(true);
                        wifiBtn.setEnabled(true);
                        if (n == 0) {
                            status.setText("Still empty. Send from Kula, then tap Get from Kula.");
                        } else {
                            String extra = ingested > 0 ? (" Picked up " + ingested + " from USB.") : "";
                            status.setText("Found " + n + (n == 1 ? " item." : " items.") + extra);
                        }
                    }
                });
            }
        }).start();
    }

    private String readToken() {
        File[] roots = new File[] {KulaPaths.internalLibraryRoot(this), KulaPaths.mediaLibraryRoot()};
        for (int i = 0; i < roots.length; i++) {
            File f = new File(roots[i], TOKEN_FILE);
            if (f.isFile()) {
                try {
                    String t = ReadingState.readAll(f).trim();
                    if (t.length() > 0) {
                        return t;
                    }
                } catch (Exception ignored) {
                }
            }
        }
        return "";
    }

    private void connectWifi() {
        if (pulling) {
            return;
        }
        final String TOKEN = readToken();
        if (TOKEN.length() == 0) {
            status.setText("Not paired yet. Send something from Kula over USB once so this Nook gets its pairing code, then try again.");
            return;
        }
        String hostRaw = hostField.getText() != null ? hostField.getText().toString().trim() : "";
        if (hostRaw.length() == 0) {
            hostRaw = DEFAULT_HOST;
            hostField.setText(hostRaw);
        }
        final String base = WifiPull.normalizeBase(hostRaw, DEFAULT_PORT);
        if (base.length() == 0) {
            status.setText("PC address looks wrong. Try " + DEFAULT_HOST);
            return;
        }

        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_HOST, hostRaw).commit();

        pulling = true;
        wifiBtn.setEnabled(false);
        lookBtn.setEnabled(false);
        status.setText("Getting from Kula…");

        final File root = KulaPaths.internalLibraryRoot(this);
        new Thread(new Runnable() {
            public void run() {
                WifiPull.Progress progress = new WifiPull.Progress() {
                    public void onProgress(final String message) {
                        showStatus(message);
                    }
                };
                WifiPull.Result first = WifiPull.pull(base, TOKEN, root, progress);
                String foundHost = null;
                String ownIp = "";
                if (first.error != null && first.unreachable) {
                    // Saved address is stale (new Wi-Fi / new lease): sweep this network for Kula.
                    ownIp = HostFinder.ownAddress();
                    showStatus("Can't reach " + base.substring("http://".length())
                            + ".\nLooking for Kula on this Wi‑Fi (" + (ownIp.length() > 0 ? ownIp : "no address") + ")…");
                    foundHost = HostFinder.find(DEFAULT_PORT, TOKEN);
                    if (foundHost != null) {
                        first = WifiPull.pull("http://" + foundHost, TOKEN, root, progress);
                    }
                }
                final WifiPull.Result result = first;
                final String found = foundHost;
                final String own = ownIp;
                if (result.error == null) {
                    WifiPull.ack(result.baseUrl, TOKEN, root);
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                            .putLong(KEY_LAST_AT, System.currentTimeMillis())
                            .putInt(KEY_LAST_N, result.total)
                            .commit();
                }
                handler.post(new Runnable() {
                    public void run() {
                        pulling = false;
                        wifiBtn.setEnabled(true);
                        lookBtn.setEnabled(true);
                        if (found != null && result.error == null) {
                            String h = found.substring(0, found.lastIndexOf(':'));
                            hostField.setText(h);
                            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_HOST, h).commit();
                        }
                        if (result.error != null) {
                            String help = own.length() == 0
                                    ? "\n\nThe Nook isn't on Wi‑Fi. Turn Wi‑Fi on and join the same network as the PC."
                                    : "\n\nThe Nook is on " + own + " but found no Kula there. Is Kula open on the PC, "
                                            + "on this same Wi‑Fi? (Phone hotspots and guest Wi‑Fi often block this.) "
                                            + "Or copy over USB instead.";
                            status.setText("Could not reach Kula.\n\n" + result.error + help);
                        } else if (result.downloaded == 0 && result.skipped == 0) {
                            status.setText("Kula has nothing to send yet. Send a note on the PC, then try again.");
                        } else {
                            status.setText("Done — "
                                    + result.downloaded + " new, "
                                    + result.skipped + " already here."
                                    + (found != null ? "\nFound Kula at " + found + "." : "")
                                    + "\n\nBack to Library to read.");
                        }
                    }
                });
            }
        }).start();
    }

    private void showStatus(final String message) {
        handler.post(new Runnable() {
            public void run() {
                status.setText(message);
            }
        });
    }

    private void showLastPull() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        long at = prefs.getLong(KEY_LAST_AT, 0L);
        if (at <= 0L) {
            status.setText("No Wi‑Fi pull yet.");
            return;
        }
        long min = (System.currentTimeMillis() - at) / 60000L;
        String when = min < 1 ? "just now" : min < 60 ? (min + " min ago") : ((min / 60) + " h ago");
        status.setText("Last pulled from Kula: " + when + " (" + prefs.getInt(KEY_LAST_N, 0) + " items on Kula).");
    }
}
