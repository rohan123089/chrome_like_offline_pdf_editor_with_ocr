package com.rohanw.kulanook;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Sleep / off face: picture (`sleep.png`) or info board (`sleep-info.json` / default).
 * Shown on SCREEN_OFF so the e-ink panel keeps a calm static image.
 */
public class SleepActivity extends Activity {
    private final BroadcastReceiver screenOn = new BroadcastReceiver() {
        public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_SCREEN_ON.equals(intent.getAction())) {
                finish();
            }
        }
    };

    public static void show(Context context) {
        Intent i = new Intent(context, SleepActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_NO_ANIMATION
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        context.startActivity(i);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_sleep);
        View root = findViewById(android.R.id.content);
        root.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                finish();
            }
        });

        File lib = KulaPaths.libraryRoot(this);
        ImageView image = (ImageView) findViewById(R.id.sleep_image);
        LinearLayout info = (LinearLayout) findViewById(R.id.sleep_info);
        File png = KulaPaths.sleepImage(lib);
        if (png.isFile()) {
            Bitmap bmp = BitmapFactory.decodeFile(png.getAbsolutePath());
            if (bmp != null) {
                image.setImageBitmap(bmp);
                image.setVisibility(View.VISIBLE);
                info.setVisibility(View.GONE);
                return;
            }
        }
        image.setVisibility(View.GONE);
        info.setVisibility(View.VISIBLE);
        paintInfo(lib);
    }

    private void paintInfo(File lib) {
        TextView title = (TextView) findViewById(R.id.sleep_title);
        TextView line1 = (TextView) findViewById(R.id.sleep_line1);
        TextView line2 = (TextView) findViewById(R.id.sleep_line2);
        TextView line3 = (TextView) findViewById(R.id.sleep_line3);

        String boardTitle = getString(R.string.sleep_default_title);
        String continueTitle = "";
        String progress = "";
        String quote = "";
        String date = new SimpleDateFormat("EEE MMM d", Locale.US).format(new Date());

        File infoFile = KulaPaths.sleepInfo(lib);
        if (infoFile.isFile()) {
            try {
                JSONObject o = new JSONObject(ReadingState.readAll(infoFile));
                if (o.optString("title", "").length() > 0) {
                    boardTitle = o.optString("title");
                }
                continueTitle = o.optString("continueTitle", "");
                progress = o.optString("progress", "");
                quote = o.optString("quote", "");
                if (o.optString("date", "").length() > 0) {
                    date = o.optString("date");
                }
            } catch (Exception ignored) {
            }
        }

        if (continueTitle.length() == 0) {
            List<BundleIndex.Item> items = BundleIndex.load(lib);
            BundleIndex.Item recent = BundleIndex.mostRecent(items);
            if (recent != null) {
                continueTitle = recent.title;
                progress = recent.progressLabel();
            }
        }

        title.setText(boardTitle);
        line1.setText(date);
        if (continueTitle.length() > 0) {
            line2.setText("Continue: " + continueTitle);
            line3.setText(progress.length() > 0 ? progress : (quote.length() > 0 ? quote : getString(R.string.sleep_tap_wake)));
        } else {
            line2.setText(quote.length() > 0 ? quote : getString(R.string.sleep_tap_wake));
            line3.setText("");
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        registerReceiver(screenOn, new IntentFilter(Intent.ACTION_SCREEN_ON));
    }

    @Override
    protected void onPause() {
        try {
            unregisterReceiver(screenOn);
        } catch (Exception ignored) {
        }
        super.onPause();
    }
}
