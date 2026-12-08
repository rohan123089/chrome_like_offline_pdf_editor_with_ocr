package com.rohanw.nookpomodoro;

import android.app.Activity;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Bundle;
import android.os.Handler;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Minimal e-ink Pomodoro for Nook Simple Touch (API 7).
 * Home: pick 25·5 or 50·10. Run: giant clock + pause/reset/done.
 */
public class PomodoroActivity extends Activity {
    private static final int SHORT_FOCUS_SEC = 25 * 60;
    private static final int SHORT_BREAK_SEC = 5 * 60;
    private static final int LONG_FOCUS_SEC = 50 * 60;
    private static final int LONG_BREAK_SEC = 10 * 60;
    private static final long TICK_MS = 1000L;

    private LinearLayout panelPick;
    private LinearLayout panelRun;
    private TextView phaseView;
    private TextView clockView;
    private Button pauseBtn;

    private final Handler handler = new Handler();
    private boolean running;
    private boolean paused;
    private boolean onBreak;
    private int focusSec;
    private int breakSec;
    /** Elapsed-realtime deadline of the current phase while running (not paused). */
    private long endAtMs;
    /** Remaining time while paused. */
    private long pausedRemainingMs;
    private int remainingSec;
    private ToneGenerator tone;

    private final Runnable tick = new Runnable() {
        public void run() {
            handler.removeCallbacks(this);
            if (!running || paused) {
                return;
            }
            syncClock();
            if (running && !paused) {
                handler.postDelayed(this, TICK_MS);
            }
        }
    };

    /**
     * Recompute remaining time from the monotonic clock (which keeps counting while the
     * CPU sleeps), advancing through any phases that finished in the meantime.
     */
    private void syncClock() {
        boolean completed = false;
        long now = SystemClock.elapsedRealtime();
        while (now >= endAtMs) {
            completed = true;
            onBreak = !onBreak;
            endAtMs += (onBreak ? breakSec : focusSec) * 1000L;
        }
        if (completed) {
            updatePhaseLabel();
            beep();
        }
        remainingSec = (int) ((endAtMs - now + 999L) / 1000L);
        renderClock();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (running && !paused) {
            stopTicker();
            tick.run();
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_pomodoro);

        panelPick = (LinearLayout) findViewById(R.id.panel_pick);
        panelRun = (LinearLayout) findViewById(R.id.panel_run);
        phaseView = (TextView) findViewById(R.id.phase);
        clockView = (TextView) findViewById(R.id.clock);
        pauseBtn = (Button) findViewById(R.id.btn_pause);

        findViewById(R.id.btn_short).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startMode(SHORT_FOCUS_SEC, SHORT_BREAK_SEC);
            }
        });
        findViewById(R.id.btn_long).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startMode(LONG_FOCUS_SEC, LONG_BREAK_SEC);
            }
        });
        pauseBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                togglePause();
            }
        });
        findViewById(R.id.btn_reset).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                resetCurrentPhase();
            }
        });
        findViewById(R.id.btn_done).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                stopToPick();
            }
        });

        try {
            tone = new ToneGenerator(AudioManager.STREAM_ALARM, 80);
        } catch (RuntimeException e) {
            tone = null;
        }

        showPick();
    }

    @Override
    protected void onDestroy() {
        stopTicker();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (tone != null) {
            tone.release();
            tone = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (panelRun.getVisibility() == View.VISIBLE) {
            stopToPick();
            return;
        }
        super.onBackPressed();
    }

    private void startMode(int focus, int brk) {
        focusSec = focus;
        breakSec = brk;
        onBreak = false;
        remainingSec = focusSec;
        endAtMs = SystemClock.elapsedRealtime() + focusSec * 1000L;
        paused = false;
        running = true;
        showRun();
        setKeepAwake(true);
        updatePhaseLabel();
        renderClock();
        pauseBtn.setText(R.string.pause);
        stopTicker();
        handler.postDelayed(tick, TICK_MS);
    }

    private void togglePause() {
        if (!running) {
            return;
        }
        if (paused) {
            paused = false;
            endAtMs = SystemClock.elapsedRealtime() + pausedRemainingMs;
            pauseBtn.setText(R.string.pause);
            stopTicker();
            handler.postDelayed(tick, TICK_MS);
        } else {
            syncClock();
            paused = true;
            pausedRemainingMs = Math.max(0L, endAtMs - SystemClock.elapsedRealtime());
            pauseBtn.setText(R.string.resume);
            stopTicker();
        }
    }

    private void resetCurrentPhase() {
        stopTicker();
        long full = (onBreak ? breakSec : focusSec) * 1000L;
        remainingSec = onBreak ? breakSec : focusSec;
        if (paused) {
            // Stay paused: just restore the full phase length.
            pausedRemainingMs = full;
            pauseBtn.setText(R.string.resume);
        } else {
            endAtMs = SystemClock.elapsedRealtime() + full;
            pauseBtn.setText(R.string.pause);
        }
        renderClock();
        if (running && !paused) {
            handler.postDelayed(tick, TICK_MS);
        }
    }

    private void stopToPick() {
        running = false;
        paused = false;
        onBreak = false;
        stopTicker();
        setKeepAwake(false);
        showPick();
    }

    private void showPick() {
        panelPick.setVisibility(View.VISIBLE);
        panelRun.setVisibility(View.GONE);
    }

    private void showRun() {
        panelPick.setVisibility(View.GONE);
        panelRun.setVisibility(View.VISIBLE);
    }

    private void updatePhaseLabel() {
        phaseView.setText(onBreak ? R.string.phase_break : R.string.phase_focus);
    }

    private void renderClock() {
        int sec = remainingSec;
        if (sec < 0) {
            sec = 0;
        }
        int m = sec / 60;
        int s = sec % 60;
        String mm = m < 10 ? "0" + m : String.valueOf(m);
        String ss = s < 10 ? "0" + s : String.valueOf(s);
        clockView.setText(mm + ":" + ss);
    }

    private void stopTicker() {
        handler.removeCallbacks(tick);
    }

    private void setKeepAwake(boolean on) {
        if (on) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    private void beep() {
        if (tone == null) {
            return;
        }
        try {
            tone.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 600);
        } catch (RuntimeException e) {
            // Ignore audio failures on e-ink hardware.
        }
    }
}
