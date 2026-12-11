package th.cloudup.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.ForegroundInfo
import java.util.Locale

/** Upload notifications: one ongoing progress notification and one summary. */
object Notifications {

    private const val CHANNEL = "uploads"
    private const val PROGRESS_ID = 41
    private const val SUMMARY_ID = 42
    private const val PRIMARY_ID = 43

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val channel = NotificationChannel(CHANNEL, "การส่งไฟล์", NotificationManager.IMPORTANCE_LOW)
        channel.description = "ความคืบหน้าการอัปโหลด"
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
    }

    fun progress(context: Context, done: Int, total: Int, sent: Long, bytes: Long): ForegroundInfo {
        // Permille keeps totals over 2 GB inside Int.
        val permille = ((sent.coerceIn(0L, bytes.coerceAtLeast(1L)) * 1000L) / bytes.coerceAtLeast(1L)).toInt()
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_cloud)
            .setContentTitle("กำลังส่ง $done/$total ไฟล์")
            .setProgress(1000, permille, false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent(context))
            .build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(PROGRESS_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(PROGRESS_ID, notification)
        }
    }

    fun summary(context: Context, done: Int, failed: Int) {
        val text = if (failed > 0) "ส่งเสร็จ $done ไฟล์ · ไม่สำเร็จ $failed" else "ส่งเสร็จ $done ไฟล์"
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_cloud)
            .setContentTitle(text)
            .setAutoCancel(true)
            .setOngoing(false)
            .setContentIntent(openIntent(context))
            .build()
        context.getSystemService(NotificationManager::class.java)?.notify(SUMMARY_ID, notification)
    }

    fun finish(context: Context, done: Int, total: Int, bytesTotal: Long) {
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_cloud)
            .setContentTitle("กำลังส่ง $done/$total ไฟล์")
            .setProgress(1000, 1000, false)
            .setOngoing(false)
            .setAutoCancel(true)
            .setContentIntent(openIntent(context))
            .build()
        context.getSystemService(NotificationManager::class.java)?.notify(FINISHED_ID, notification)
    }

    private const val FINISHED_ID = 44

    private fun openIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            context,
            PRIMARY_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun percentText(sent: Long, total: Long): String {
        if (total <= 0L) return "0%"
        return String.format(Locale.US, "%d%%", (sent * 100) / total)
    }
}
