package com.rohanw.kulanook;

import android.content.Context;
import android.util.AttributeSet;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.webkit.WebView;

/**
 * WebView for e-ink paging (API 7 safe).
 *
 * - Exposes the real scrollable height (computeVerticalScrollRange) so paging never
 *   depends on getContentHeight()*getScale(), which is wrong on the Nook's WebView.
 * - Turns finger drags into swipe events instead of free-scrolling (page-aligned reading).
 * - Plain taps are reported with their position; taps on links still go to the page.
 */
public class PagerWebView extends WebView {
    public interface Listener {
        /** @param direction +1 next page, -1 previous page */
        void onSwipe(int direction);

        void onTap(float x, float width);

        /** Finger held down in place: open the options. */
        void onLongPress();
    }

    private static final int SRC_ANCHOR_TYPE = 7;
    private static final int SRC_IMAGE_ANCHOR_TYPE = 8;

    private static final int TAP_DELAY_MS = 450;

    private Listener listener;
    private Runnable pendingTap;
    private float downX;
    private float downY;
    private boolean dragged;
    private boolean longPressed;
    private Runnable pendingLongPress;
    private final int slop;

    public PagerWebView(Context context) {
        super(context);
        slop = ViewConfiguration.get(context).getScaledTouchSlop();
    }

    public PagerWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
        slop = ViewConfiguration.get(context).getScaledTouchSlop();
    }

    /** A link was followed: the tap was not a page/options tap. */
    public void cancelPendingTap() {
        if (pendingTap != null) {
            removeCallbacks(pendingTap);
            pendingTap = null;
        }
    }

    private void cancelHoldTimer() {
        if (pendingLongPress != null) {
            removeCallbacks(pendingLongPress);
            pendingLongPress = null;
        }
    }

    public void setListener(Listener l) {
        listener = l;
    }

    /** Total scrollable content height in device pixels. */
    public int contentRange() {
        return computeVerticalScrollRange();
    }

    /** Largest valid scrollY. */
    public int maxScrollY() {
        return Math.max(0, contentRange() - getHeight());
    }

    private boolean onLink() {
        try {
            HitTestResult r = getHitTestResult();
            if (r == null) {
                return false;
            }
            int t = r.getType();
            return t == SRC_ANCHOR_TYPE || t == SRC_IMAGE_ANCHOR_TYPE;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public boolean onTouchEvent(MotionEvent ev) {
        int action = ev.getAction() & MotionEvent.ACTION_MASK;
        if (action == MotionEvent.ACTION_DOWN) {
            cancelPendingTap();
            downX = ev.getX();
            downY = ev.getY();
            dragged = false;
            longPressed = false;
            super.onTouchEvent(ev);
            cancelHoldTimer();
            pendingLongPress = new Runnable() {
                public void run() {
                    pendingLongPress = null;
                    if (!dragged && listener != null) {
                        longPressed = true;
                        // Stop the WebView from starting its own text selection / link menu.
                        long now = android.os.SystemClock.uptimeMillis();
                        MotionEvent cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, downX, downY, 0);
                        PagerWebView.super.onTouchEvent(cancel);
                        cancel.recycle();
                        listener.onLongPress();
                    }
                }
            };
            postDelayed(pendingLongPress, ViewConfiguration.getLongPressTimeout());
            return true;
        }
        if (action == MotionEvent.ACTION_MOVE) {
            if (!dragged
                    && (Math.abs(ev.getX() - downX) > slop || Math.abs(ev.getY() - downY) > slop)) {
                dragged = true;
                cancelHoldTimer();
                MotionEvent cancel = MotionEvent.obtain(ev);
                cancel.setAction(MotionEvent.ACTION_CANCEL);
                super.onTouchEvent(cancel);
                cancel.recycle();
            }
            return true;
        }
        if (action == MotionEvent.ACTION_UP) {
            cancelHoldTimer();
            if (longPressed) {
                longPressed = false;
                return true;
            }
            if (dragged) {
                float dx = ev.getX() - downX;
                float dy = ev.getY() - downY;
                float min = slop * 2f;
                if (listener != null) {
                    if (Math.abs(dx) >= Math.abs(dy)) {
                        if (Math.abs(dx) >= min) {
                            listener.onSwipe(dx < 0 ? 1 : -1);
                        }
                    } else if (Math.abs(dy) >= min) {
                        listener.onSwipe(dy < 0 ? 1 : -1);
                    }
                }
                return true;
            }
            boolean link = onLink();
            super.onTouchEvent(ev);
            if (!link && listener != null) {
                // The WebView fires a link click a moment after the finger lifts and the
                // hit test is unreliable on API 7. Wait; a link navigation cancels this tap.
                final float x = ev.getX();
                final int w = getWidth();
                cancelPendingTap();
                pendingTap = new Runnable() {
                    public void run() {
                        pendingTap = null;
                        if (listener != null) {
                            listener.onTap(x, w);
                        }
                    }
                };
                postDelayed(pendingTap, TAP_DELAY_MS);
            }
            return true;
        }
        if (action == MotionEvent.ACTION_CANCEL) {
            cancelHoldTimer();
            if (!dragged && !longPressed) {
                super.onTouchEvent(ev);
            }
            return true;
        }
        return true;
    }
}
