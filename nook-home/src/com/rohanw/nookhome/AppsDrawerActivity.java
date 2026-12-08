package com.rohanw.nookhome;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Toast;

import java.util.List;

/**
 * Allowlist only: large e-ink buttons for Kula / Pomodoro / TRMNL.
 * No sections, badges, or pin choreography.
 */
public class AppsDrawerActivity extends Activity {
    private LinearLayout list;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_apps_drawer);
        list = (LinearLayout) findViewById(R.id.app_list);
        findViewById(R.id.btn_close).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                finish();
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        rebuild();
    }

    private void rebuild() {
        list.removeAllViews();
        List apps = AppCatalog.loadAll(this);
        for (int i = 0; i < apps.size(); i++) {
            final AppEntry app = (AppEntry) apps.get(i);
            Button b = new Button(this);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.FILL_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.bottomMargin = 12;
            b.setLayoutParams(lp);
            b.setMinHeight(72);
            if (app.installed) {
                b.setText(app.label);
            } else {
                b.setText(app.label + " — " + getString(R.string.not_installed));
            }
            b.setTextSize(24);
            b.setTextColor(0xFF000000);
            b.setBackgroundResource(R.drawable.eink_button_hero);
            b.setGravity(Gravity.CENTER);
            b.setEnabled(app.installed);
            b.setOnClickListener(new View.OnClickListener() {
                public void onClick(View v) {
                    if (!app.installed) {
                        Toast.makeText(AppsDrawerActivity.this, R.string.not_installed, Toast.LENGTH_SHORT).show();
                        return;
                    }
                    Intent intent = app.launchIntent(AppsDrawerActivity.this);
                    if (intent == null) {
                        Toast.makeText(AppsDrawerActivity.this, R.string.launch_failed, Toast.LENGTH_SHORT).show();
                        return;
                    }
                    try {
                        startActivity(intent);
                    } catch (Exception e) {
                        Toast.makeText(AppsDrawerActivity.this, R.string.launch_failed, Toast.LENGTH_SHORT).show();
                    }
                }
            });
            list.addView(b);
        }
    }
}
