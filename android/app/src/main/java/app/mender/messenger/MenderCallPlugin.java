package app.mender.messenger;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(
        name = "MenderCallService",
        permissions = {
                @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
                @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
                @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications"),
                @Permission(strings = { Manifest.permission.BLUETOOTH_CONNECT }, alias = "bluetooth")
        }
)
public class MenderCallPlugin extends Plugin {
    private static WeakReference<MenderCallPlugin> instanceRef = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        instanceRef = new WeakReference<>(this);
    }

    public static void emitNativeAction(String action) {
        MenderCallPlugin plugin = instanceRef.get();
        if (plugin != null) {
            JSObject data = new JSObject();
            data.put("action", action);
            plugin.notifyListeners("callAction", data, true);
        }
    }

    public static void emitTaskRemoved() {
        MenderCallPlugin plugin = instanceRef.get();
        if (plugin != null) {
            JSObject data = new JSObject();
            data.put("reason", "task_removed");
            plugin.notifyListeners("taskRemoved", data, true);
        }
    }

    @PluginMethod
    public void requestCallPermissions(PluginCall call) {
        boolean needVideo = Boolean.TRUE.equals(call.getBoolean("video", false));
        List<String> aliases = new ArrayList<>();

        Context ctx = getContext();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            aliases.add("microphone");
        }
        if (needVideo && ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            aliases.add("camera");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            aliases.add("notifications");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            aliases.add("bluetooth");
        }

        if (aliases.isEmpty()) {
            JSObject res = new JSObject();
            res.put("microphone", true);
            res.put("camera", !needVideo || ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED);
            res.put("notifications", true);
            call.resolve(res);
            return;
        }

        requestPermissionForAliases(aliases.toArray(new String[0]), call, "permissionsCallback");
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("microphone", getPermissionState("microphone") == PermissionState.GRANTED);
        res.put("camera", getPermissionState("camera") == PermissionState.GRANTED);
        res.put("notifications", Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(res);
    }

    @PluginMethod
    public void startCallService(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, CallForegroundService.class);
        intent.setAction(CallForegroundService.ACTION_START);
        intent.putExtra(CallForegroundService.EXTRA_CALL_ID, call.getString("callId", ""));
        intent.putExtra(CallForegroundService.EXTRA_PEER_NAME, call.getString("peerName", "Собеседник"));
        intent.putExtra(CallForegroundService.EXTRA_CALL_TYPE, call.getString("callType", "audio"));
        intent.putExtra(CallForegroundService.EXTRA_STATUS_TEXT, call.getString("statusText", "Активный звонок"));
        intent.putExtra(CallForegroundService.EXTRA_IS_MUTED, Boolean.TRUE.equals(call.getBoolean("isMuted", false)));
        intent.putExtra(CallForegroundService.EXTRA_IS_SPEAKER_ON, Boolean.TRUE.equals(call.getBoolean("isSpeakerOn", false)));
        Double startedAt = call.getDouble("startedAtMs", (double) System.currentTimeMillis());
        intent.putExtra(CallForegroundService.EXTRA_STARTED_AT_MS, startedAt != null ? startedAt.longValue() : System.currentTimeMillis());

        ContextCompat.startForegroundService(ctx, intent);
        JSObject res = new JSObject();
        res.put("started", true);
        call.resolve(res);
    }

    @PluginMethod
    public void updateCallService(PluginCall call) {
        if (!CallForegroundService.isCallActive()) {
            startCallService(call);
            return;
        }
        Context ctx = getContext();
        Intent intent = new Intent(ctx, CallForegroundService.class);
        intent.setAction(CallForegroundService.ACTION_UPDATE);
        if (call.hasOption("peerName")) {
            intent.putExtra(CallForegroundService.EXTRA_PEER_NAME, call.getString("peerName", "Собеседник"));
        }
        if (call.hasOption("callType")) {
            intent.putExtra(CallForegroundService.EXTRA_CALL_TYPE, call.getString("callType", "audio"));
        }
        if (call.hasOption("statusText")) {
            intent.putExtra(CallForegroundService.EXTRA_STATUS_TEXT, call.getString("statusText", "Активный звонок"));
        }
        if (call.hasOption("isMuted")) {
            intent.putExtra(CallForegroundService.EXTRA_IS_MUTED, Boolean.TRUE.equals(call.getBoolean("isMuted", false)));
        }
        if (call.hasOption("isSpeakerOn")) {
            intent.putExtra(CallForegroundService.EXTRA_IS_SPEAKER_ON, Boolean.TRUE.equals(call.getBoolean("isSpeakerOn", false)));
        }
        if (call.hasOption("startedAtMs")) {
            Double startedAt = call.getDouble("startedAtMs");
            if (startedAt != null) {
                intent.putExtra(CallForegroundService.EXTRA_STARTED_AT_MS, startedAt.longValue());
            }
        }
        ctx.startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void stopCallService(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, CallForegroundService.class);
        intent.setAction(CallForegroundService.ACTION_STOP);
        ctx.startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void setSpeakerphone(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        CallForegroundService.applySpeakerphoneStatic(getContext(), enabled);
        call.resolve();
    }
}
