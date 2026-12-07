package com.rohanw.kulasatchel.remind

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.rohanw.kulasatchel.MainActivity
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Schedules card `remind_at` stamps as exact-ish alarms → notification. */
object RemindAlarms {
    const val CHANNEL = "keep-reminders"
    const val ACTION_FIRE = "com.rohanw.kulasatchel.REMIND_FIRE"
    const val EXTRA_REL = "rel"
    const val EXTRA_TITLE = "title"
    const val EXTRA_WHEN = "when"

    fun ensureChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Keep reminders", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Reminders from Keep cards"
            },
        )
    }

    fun schedule(ctx: Context, rel: String, title: String, remindAtIso: String, display: String) {
        ensureChannel(ctx)
        cancel(ctx, rel)
        val whenMs = parseIsoMillis(remindAtIso) ?: return
        if (whenMs <= System.currentTimeMillis() + 2_000) {
            // past or immediate — fire once soon
            showNotification(ctx, rel, title, display.ifBlank { "Reminder" })
            return
        }
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        val pi = pending(ctx, rel, title, display)
        try {
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, whenMs, pi)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, whenMs, pi)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, whenMs, pi)
        }
    }

    fun cancel(ctx: Context, rel: String) {
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        am.cancel(pending(ctx, rel, "", ""))
    }

    fun showNotification(ctx: Context, rel: String, title: String, whenLabel: String) {
        ensureChannel(ctx)
        val open = PendingIntent.getActivity(
            ctx,
            rel.hashCode(),
            Intent(ctx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("open_card", rel)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notif = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(title.ifBlank { "Keep reminder" })
            .setContentText(whenLabel.ifBlank { "Time for this card" })
            .setContentIntent(open)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .build()
        runCatching {
            NotificationManagerCompat.from(ctx).notify(rel.hashCode() and 0x7fffffff, notif)
        }
    }

    fun parseIsoMillis(iso: String): Long? {
        val s = iso.trim().trim('"')
        if (s.isEmpty()) return null
        return runCatching {
            OffsetDateTime.parse(s).toInstant().toEpochMilli()
        }.recoverCatching {
            java.time.LocalDateTime.parse(s).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
        }.recoverCatching {
            java.time.LocalDate.parse(s).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        }.getOrNull()
    }

    /** Build ISO for today/tomorrow 9:00 local from the reminder sheet. */
    fun isoForDay(dayIso: String, hour: Int = 9, minute: Int = 0): String {
        val zone = ZoneId.systemDefault()
        val local = java.time.LocalDate.parse(dayIso).atTime(hour, minute).atZone(zone).toOffsetDateTime()
        return local.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)
    }

    fun displayFor(dayIso: String, hour: Int = 9, minute: Int = 0): String {
        val d = java.time.LocalDate.parse(dayIso)
        val fmt = DateTimeFormatter.ofPattern("EEE MMM d", Locale.US)
        val ampm = if (hour < 12) "AM" else "PM"
        val h12 = ((hour + 11) % 12) + 1
        val mm = minute.toString().padStart(2, '0')
        return "${d.format(fmt)} · $h12:$mm $ampm"
    }

    private fun pending(ctx: Context, rel: String, title: String, display: String): PendingIntent {
        val i = Intent(ctx, RemindReceiver::class.java).apply {
            action = ACTION_FIRE
            putExtra(EXTRA_REL, rel)
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_WHEN, display)
        }
        return PendingIntent.getBroadcast(
            ctx,
            rel.hashCode(),
            i,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

class RemindReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != RemindAlarms.ACTION_FIRE) return
        val rel = intent.getStringExtra(RemindAlarms.EXTRA_REL).orEmpty()
        val title = intent.getStringExtra(RemindAlarms.EXTRA_TITLE).orEmpty()
        val `when` = intent.getStringExtra(RemindAlarms.EXTRA_WHEN).orEmpty()
        RemindAlarms.showNotification(context, rel, title, `when`)
    }
}

/** Re-schedule reminders after reboot from vault cards that have remind_at. */
class RemindBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return
        // MainActivity / ViewModel refresh will reschedule; kick a light pass via prefs flag.
        context.getSharedPreferences("satchel_remind", Context.MODE_PRIVATE)
            .edit().putBoolean("reschedule_needed", true).apply()
    }
}
