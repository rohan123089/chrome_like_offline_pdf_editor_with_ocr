package com.rohanw.nookhome;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;

/**
 * Awake home: pinned extras above; fixed Library | Apps | Settings bar below.
 * Long-press Settings opens Wi‑Fi.
 */
public class HomeActivity extends Activity {
    private static final String KULA_PKG = "com.rohanw.kulanook";
    private static final String KULA_ACTIVITY = "com.rohanw.kulanook.LibraryActivity";

    private PinStore pins;
    private LinearLayout pinRow;
    private TextView noPins;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_home);
        pins = new PinStore(this);
        pinRow = (LinearLayout) findViewById(R.id.pin_row);
        noPins = (TextView) findViewById(R.id.no_pins);

        findViewById(R.id.btn_library).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                openLibrary();
            }
        });
        findViewById(R.id.btn_apps).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(HomeActivity.this, AppsDrawerActivity.class));
            }
        });
        View settings = findViewById(R.id.btn_settings);
        settings.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (!SystemIntents.openSettings(HomeActivity.this)) {
                    Toast.makeText(HomeActivity.this, R.string.settings_failed, Toast.LENGTH_SHORT).show();
                }
            }
        });
        settings.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View v) {
                if (!SystemIntents.openWifi(HomeActivity.this)) {
                    Toast.makeText(HomeActivity.this, R.string.wifi_failed, Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshPins();
    }

    private void openLibrary() {
        AppEntry kula = new AppEntry("Kula", KULA_PKG, KULA_ACTIVITY, true);
        Intent intent = kula.launchIntent(this);
        if (intent == null) {
            Toast.makeText(this, R.string.library_failed, Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, R.string.library_failed, Toast.LENGTH_SHORT).show();
        }
    }

    private void refreshPins() {
        pinRow.removeAllViews();
        List all = AppCatalog.loadAll(this);
        List pinned = AppCatalog.resolvePins(all, pins.getPins());
        if (pinned.isEmpty()) {
            noPins.setVisibility(View.VISIBLE);
            pinRow.setVisibility(View.GONE);
            return;
        }
        noPins.setVisibility(View.GONE);
        pinRow.setVisibility(View.VISIBLE);

        for (int i = 0; i < pinned.size(); i++) {
            final AppEntry app = (AppEntry) pinned.get(i);
            Button b = new Button(this);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.FILL_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.bottomMargin = 10;
            b.setLayoutParams(lp);
            b.setMinHeight(64);
            b.setText(app.label);
            b.setTextSize(22);
            b.setTextColor(0xFF000000);
            b.setBackgroundResource(R.drawable.eink_button_hero);
            b.setGravity(Gravity.CENTER);
            b.setOnClickListener(new View.OnClickListener() {
                public void onClick(View v) {
                    launch(app);
                }
            });
            b.setOnLongClickListener(new View.OnLongClickListener() {
                public boolean onLongClick(View v) {
                    pins.unpin(app.key());
                    refreshPins();
                    Toast.makeText(HomeActivity.this, R.string.unpin, Toast.LENGTH_SHORT).show();
                    return true;
                }
            });
            pinRow.addView(b);
        }
    }

    private void launch(AppEntry app) {
        Intent intent = app.launchIntent(this);
        if (intent == null) {
            Toast.makeText(this, R.string.launch_failed, Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, R.string.launch_failed, Toast.LENGTH_SHORT).show();
        }
    }
}
