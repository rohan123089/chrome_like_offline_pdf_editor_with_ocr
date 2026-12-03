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
    private static final String DEFAULT_HOST = "10.0.0.32";
    /** Must match desktop LAN_TOKEN in electron/nookBundle.cjs */
    private static final String TOKEN = "kula";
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
        int ingested = KulaPaths.ingestMediaIntoInternal(this);
        File root = KulaPaths.libraryRoot(this);
        List<BundleIndex.Item> items = BundleIndex.load(root);
        int n = items.size();
        if (n == 0) {
            status.setText("Still empty. Send from Kula, then tap Get from Kula.");
        } else {
            String extra = ingested > 0 ? (" Picked up " + ingested + " from USB.") : "";
            status.setText("Found " + n + (n == 1 ? " item." : " items.") + extra);
        }
    }

    private void connectWifi() {
        if (pulling) {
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
                final WifiPull.Result result = WifiPull.pull(base, TOKEN, root, new WifiPull.Progress() {
                    public void onProgress(final String message) {
                        handler.post(new Runnable() {
                            public void run() {
                                status.setText(message);
                            }
                        });
                    }
                });
                handler.post(new Runnable() {
                    public void run() {
                        pulling = false;
                        wifiBtn.setEnabled(true);
                        lookBtn.setEnabled(true);
                        if (result.error != null) {
                            status.setText("Could not reach Kula.\n\n" + result.error
                                    + "\n\nSame Wi‑Fi? Is Kula open on the PC?");
                        } else if (result.downloaded == 0 && result.skipped == 0) {
                            status.setText("Kula has nothing to send yet. Send a note on the PC, then try again.");
                        } else {
                            status.setText("Done — "
                                    + result.downloaded + " new, "
                                    + result.skipped + " already here.\n\nBack to Library to read.");
                        }
                    }
                });
            }
        }).start();
    }
}
