package app.disha.maps;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Keeps Disha alive while navigating with the screen off or another app in front. Android stops
 * ordinary apps within moments of the screen locking; a foreground service with a visible
 * notification is how navigation apps are allowed to carry on. It does no work of its own: the
 * page keeps guiding, the app keeps reading the GPS, and this just holds the process (and the CPU)
 * awake until navigation ends.
 */
public class NavService extends Service {
    private static final String CHANNEL = "navigation";
    private static final int ID = 1;
    private static final long MAX_HOLD_MS = 4L * 60 * 60 * 1000;

    private PowerManager.WakeLock wake;

    static void start(Context c) {
        c.startForegroundService(new Intent(c, NavService.class));
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, NavService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL, getString(R.string.nav_channel_name), NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            nm.createNotificationChannel(channel);
        }

        Intent open = new Intent(this, MainActivity.class);
        open.setAction(Intent.ACTION_MAIN);
        open.addCategory(Intent.CATEGORY_LAUNCHER);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification n = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_nav)
                .setContentTitle(getString(R.string.nav_notification_title))
                .setContentText(getString(R.string.nav_notification_text))
                .setCategory(Notification.CATEGORY_NAVIGATION)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(tap)
                .build();

        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(ID, n);
            }
        } catch (RuntimeException e) {
            // Android refused (for example the location permission was taken away): do not crash
            // the app, guidance simply carries on while Disha is on screen.
            stopSelf();
            return START_NOT_STICKY;
        }

        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "disha:navigation");
                wake.setReferenceCounted(false);
            }
        }
        if (wake != null && !wake.isHeld()) {
            wake.acquire(MAX_HOLD_MS); // a safety limit: a normal journey is far shorter
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf(); // swiped away from recents: nothing is steering any more
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (wake != null && wake.isHeld()) {
            wake.release();
        }
        wake = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
