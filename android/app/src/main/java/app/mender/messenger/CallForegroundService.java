package app.mender.messenger;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.util.List;

public class CallForegroundService extends Service {
    public static final String CHANNEL_ID = "mender_active_call_channel";
    public static final int NOTIFICATION_ID = 7041;

    public static final String ACTION_START = "app.mender.messenger.CALL_START";
    public static final String ACTION_UPDATE = "app.mender.messenger.CALL_UPDATE";
    public static final String ACTION_STOP = "app.mender.messenger.CALL_STOP";
    public static final String ACTION_TOGGLE_MUTE = "app.mender.messenger.CALL_TOGGLE_MUTE";
    public static final String ACTION_TOGGLE_SPEAKER = "app.mender.messenger.CALL_TOGGLE_SPEAKER";
    public static final String ACTION_END_CALL = "app.mender.messenger.CALL_END";
    public static final String ACTION_OPEN_CALL = "app.mender.messenger.CALL_OPEN";

    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_PEER_NAME = "peerName";
    public static final String EXTRA_CALL_TYPE = "callType";
    public static final String EXTRA_STATUS_TEXT = "statusText";
    public static final String EXTRA_IS_MUTED = "isMuted";
    public static final String EXTRA_IS_SPEAKER_ON = "isSpeakerOn";
    public static final String EXTRA_STARTED_AT_MS = "startedAtMs";

    private static volatile boolean active = false;
    private static volatile String currentCallId = "";
    private static volatile String currentPeerName = "Собеседник";
    private static volatile String currentCallType = "audio";
    private static volatile String currentStatusText = "Активный звонок";
    private static volatile boolean currentIsMuted = false;
    private static volatile boolean currentIsSpeakerOn = false;
    private static volatile long currentStartedAtMs = 0L;

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private int previousAudioMode = AudioManager.MODE_NORMAL;
    private boolean audioConfigured = false;

    public static boolean isCallActive() {
        return active;
    }

    public static void applySpeakerphoneStatic(Context context, boolean enabled) {
        currentIsSpeakerOn = enabled;
        AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        try {
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
                AudioDeviceInfo targetDevice = null;
                if (enabled) {
                    for (AudioDeviceInfo dev : devices) {
                        if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            targetDevice = dev;
                            break;
                        }
                    }
                } else {
                    for (AudioDeviceInfo dev : devices) {
                        int type = dev.getType();
                        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                || type == AudioDeviceInfo.TYPE_BLE_HEADSET
                                || type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                                || type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                            targetDevice = dev;
                            break;
                        }
                    }
                    if (targetDevice == null) {
                        for (AudioDeviceInfo dev : devices) {
                            if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                                targetDevice = dev;
                                break;
                            }
                        }
                    }
                }
                if (targetDevice != null) {
                    am.setCommunicationDevice(targetDevice);
                } else {
                    am.setSpeakerphoneOn(enabled);
                }
            } else {
                am.setSpeakerphoneOn(enabled);
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        if (intent == null) {
            if (active) {
                startOrUpdateForeground();
                return START_STICKY;
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            teardownAndStop();
            return START_NOT_STICKY;
        }

        if (ACTION_TOGGLE_MUTE.equals(action)) {
            currentIsMuted = !currentIsMuted;
            MenderCallPlugin.emitNativeAction("toggle_mute");
            if (active) {
                startOrUpdateForeground();
            }
            return START_STICKY;
        }

        if (ACTION_TOGGLE_SPEAKER.equals(action)) {
            boolean nextSpeaker = !currentIsSpeakerOn;
            applySpeakerphoneStatic(this, nextSpeaker);
            MenderCallPlugin.emitNativeAction("toggle_speaker");
            if (active) {
                startOrUpdateForeground();
            }
            return START_STICKY;
        }

        if (ACTION_END_CALL.equals(action)) {
            MenderCallPlugin.emitNativeAction("end_call");
            teardownAndStop();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action) || ACTION_UPDATE.equals(action)) {
            if (intent.hasExtra(EXTRA_CALL_ID)) {
                String id = intent.getStringExtra(EXTRA_CALL_ID);
                if (id != null) currentCallId = id;
            }
            if (intent.hasExtra(EXTRA_PEER_NAME)) {
                String name = intent.getStringExtra(EXTRA_PEER_NAME);
                if (name != null && !name.trim().isEmpty()) currentPeerName = name.trim();
            }
            if (intent.hasExtra(EXTRA_CALL_TYPE)) {
                String cType = intent.getStringExtra(EXTRA_CALL_TYPE);
                if (cType != null) currentCallType = cType;
            }
            if (intent.hasExtra(EXTRA_STATUS_TEXT)) {
                String st = intent.getStringExtra(EXTRA_STATUS_TEXT);
                if (st != null && !st.trim().isEmpty()) currentStatusText = st.trim();
            }
            if (intent.hasExtra(EXTRA_IS_MUTED)) {
                currentIsMuted = intent.getBooleanExtra(EXTRA_IS_MUTED, currentIsMuted);
            }
            if (intent.hasExtra(EXTRA_IS_SPEAKER_ON)) {
                currentIsSpeakerOn = intent.getBooleanExtra(EXTRA_IS_SPEAKER_ON, currentIsSpeakerOn);
            }
            if (intent.hasExtra(EXTRA_STARTED_AT_MS)) {
                long started = intent.getLongExtra(EXTRA_STARTED_AT_MS, 0L);
                if (started > 0L) currentStartedAtMs = started;
            } else if (currentStartedAtMs <= 0L) {
                currentStartedAtMs = System.currentTimeMillis();
            }

            active = true;
            acquireLocksAndAudioFocus();
            applySpeakerphoneStatic(this, currentIsSpeakerOn);
            startOrUpdateForeground();
            return START_STICKY;
        }

        return START_NOT_STICKY;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
            if (existing == null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        "Активные звонки Mender",
                        NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription("Поддержание аудио- и видеозвонков в фоновом режиме и на экране блокировки");
                channel.setShowBadge(false);
                channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                channel.setSound(null, null);
                channel.enableVibration(false);
                nm.createNotificationChannel(channel);
            }
        }
    }

    private PendingIntent createServiceActionIntent(String action, int requestCode) {
        Intent i = new Intent(this, CallForegroundService.class);
        i.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getService(this, requestCode, i, flags);
    }

    private PendingIntent createContentIntent() {
        Intent i = new Intent(this, MainActivity.class);
        i.setAction(ACTION_OPEN_CALL);
        i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(this, 700, i, flags);
    }

    private int computeForegroundServiceTypes() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return 0;
        }
        int types = 0;
        boolean hasMicPerm = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        boolean hasCamPerm = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (hasMicPerm) {
                types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            if ("video".equals(currentCallType) && hasCamPerm) {
                types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            }
        }
        types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
        return types;
    }

    private void startOrUpdateForeground() {
        String typeLabel = "video".equals(currentCallType) ? "Видеозвонок" : "Аудиозвонок";
        String muteSuffix = currentIsMuted ? " · Микрофон выкл." : "";
        String contentText = typeLabel + " · " + currentStatusText + muteSuffix;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.sym_call_outgoing)
                .setContentTitle(currentPeerName)
                .setContentText(contentText)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setContentIntent(createContentIntent())
                .addAction(
                        currentIsMuted ? android.R.drawable.ic_lock_silent_mode_off : android.R.drawable.ic_btn_speak_now,
                        currentIsMuted ? "Вкл. микр." : "Выкл. микр.",
                        createServiceActionIntent(ACTION_TOGGLE_MUTE, 701)
                )
                .addAction(
                        android.R.drawable.ic_lock_silent_mode_off,
                        currentIsSpeakerOn ? "Динамик: Вкл" : "Динамик",
                        createServiceActionIntent(ACTION_TOGGLE_SPEAKER, 702)
                )
                .addAction(
                        android.R.drawable.ic_menu_close_clear_cancel,
                        "Завершить",
                        createServiceActionIntent(ACTION_END_CALL, 703)
                );

        if (currentStartedAtMs > 0L) {
            builder.setWhen(currentStartedAtMs);
            builder.setUsesChronometer(true);
            builder.setShowWhen(true);
        }

        Notification notification = builder.build();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int fgsTypes = computeForegroundServiceTypes();
                startForeground(NOTIFICATION_ID, notification, fgsTypes);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (SecurityException secEx) {
            // Fallback to mediaPlayback-only FGS if mic/cam permission wasn't granted yet
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    private void acquireLocksAndAudioFocus() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Mender::CallPartialWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Throwable ignored) {
        }

        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                            : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "Mender::CallWifiLock");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Throwable ignored) {
        }

        if (audioManager != null && !audioConfigured) {
            try {
                previousAudioMode = audioManager.getMode();
                audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build();
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                            .setAudioAttributes(attrs)
                            .setAcceptsDelayedFocusGain(true)
                            .setOnAudioFocusChangeListener(focusChange -> {
                                // Keep call routing intact across transient audio ducking
                            })
                            .build();
                    audioManager.requestAudioFocus(audioFocusRequest);
                } else {
                    audioManager.requestAudioFocus(
                            null,
                            AudioManager.STREAM_VOICE_CALL,
                            AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
                    );
                }
                audioConfigured = true;
            } catch (Throwable ignored) {
            }
        }
    }

    private void releaseLocksAndAudioFocus() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Throwable ignored) {
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Throwable ignored) {
        }
        if (audioManager != null && audioConfigured) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    audioManager.clearCommunicationDevice();
                } else {
                    audioManager.setSpeakerphoneOn(false);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                    audioManager.abandonAudioFocusRequest(audioFocusRequest);
                } else {
                    audioManager.abandonAudioFocus(null);
                }
                audioManager.setMode(previousAudioMode);
            } catch (Throwable ignored) {
            }
            audioConfigured = false;
        }
    }

    private void teardownAndStop() {
        active = false;
        currentCallId = "";
        currentStartedAtMs = 0L;
        releaseLocksAndAudioFocus();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Throwable ignored) {
        }
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        MenderCallPlugin.emitTaskRemoved();
        teardownAndStop();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        active = false;
        releaseLocksAndAudioFocus();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
