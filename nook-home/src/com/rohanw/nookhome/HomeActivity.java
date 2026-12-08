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
 * Clean home: pinned apps above, Apps drawer button below.
 * Stock B&N shelf stays available by launching Library from Pins / All apps.
 */
public class HomeActivity extends Activity {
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
        findViewById(R.id.btn_apps).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(HomeActivity.this, AppsDrawerActivity.class));
            }
        });
        findViewById(R.id.btn_settings).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (!SystemIntents.openSettings(HomeActivity.this)) {
                    Toast.makeText(HomeActivity.this, R.string.settings_failed, Toast.LENGTH_SHORT).show();
                }
            }
        });
        findViewById(R.id.btn_wifi).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (!SystemIntents.openWifi(HomeActivity.this)) {
                    Toast.makeText(HomeActivity.this, R.string.wifi_failed, Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshPins();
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
        try {
            startActivity(app.launchIntent());
        } catch (Exception e) {
            Toast.makeText(this, R.string.launch_failed, Toast.LENGTH_SHORT).show();
        }
    }
}
