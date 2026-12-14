package com.sowaka.connect

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Hosts Flutter, and swaps the launcher icon on request. A FragmentActivity, so
 * the phone's own lock prompt (Payroll) can be shown (local_auth).
 *
 * Android has no alternate-icon API; the icon belongs to whichever launcher
 * component is enabled. The manifest declares one alias per company, all
 * disabled, and this enables the one asked for and disables the rest.
 *
 * The swap waits until the app leaves the screen. Disabling the component a
 * running task was launched from makes Android drop that task on the spot,
 * even with DONT_KILL_APP — which looked like the app closing itself the
 * moment it signed in. Done once the user has gone Home the task is dropped
 * while nobody is looking at it, and the next tap on the new icon starts
 * the app afresh. Leaving for the camera or Settings does not count: the
 * user is coming straight back, and must find the app where they left it.
 */
class MainActivity : FlutterFragmentActivity() {
    private val aliases = mapOf(
        "AppIconConvrse" to ".LauncherConvrse",
        "AppIconAcmt" to ".LauncherAcmt",
        "AppIconCde" to ".LauncherCde",
        "AppIconHrorgsol" to ".LauncherHrorgsol",
        "AppIconMaxima" to ".LauncherMaxima",
    )

    /** The icon asked for, held until the app is in the background. */
    private var pendingIcon: String? = null
    private var hasPendingIcon = false

    /**
     * Set when the user themselves left — Home, recents — as opposed to the
     * app opening the camera, a picker or Settings, which also stops this
     * activity but has the user coming straight back to where they were.
     */
    private var userLeft = false

    /**
     * This activity started another one — the camera, a picker, Settings.
     * Android reports that as the user leaving too, so it is noted here and
     * the leave hint that follows is ignored.
     */
    private var selfLaunched = false

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "sowaka/notification_sounds")
            .setMethodCallHandler { call, result ->
                if (call.method != "contentUri") {
                    result.notImplemented()
                    return@setMethodCallHandler
                }
                try {
                    result.success(notificationSoundUri(call.argument<String>("path") ?: ""))
                } catch (error: Exception) {
                    result.error("sound_uri", error.message, null)
                }
            }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "sowaka/app_icon")
            .setMethodCallHandler { call, result ->
                if (call.method != "use") {
                    result.notImplemented()
                    return@setMethodCallHandler
                }
                val name = call.argument<String>("name")
                if (isCurrent(name)) {
                    // Already wearing it: nothing to schedule.
                    hasPendingIcon = false
                } else {
                    pendingIcon = name
                    hasPendingIcon = true
                }
                result.success(null)
            }
    }

    override fun startActivity(intent: Intent?, options: Bundle?) {
        selfLaunched = true
        super.startActivity(intent, options)
    }

    @Suppress("DEPRECATION")
    // FlutterFragmentActivity (ComponentActivity) declares the intent non-null here.
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        selfLaunched = true
        super.startActivityForResult(intent, requestCode, options)
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Home or recents, unless this activity itself just opened something.
        if (!selfLaunched) userLeft = true
    }

    override fun onResume() {
        super.onResume()
        // Back on screen: whatever was noted about leaving no longer holds.
        selfLaunched = false
        userLeft = false
    }

    override fun onStop() {
        super.onStop()
        val left = userLeft
        userLeft = false
        if (!hasPendingIcon || !left) return
        hasPendingIcon = false
        try {
            useIcon(pendingIcon)
        } catch (_: Exception) {
            // An icon is decoration; the app must never fail over it.
        }
    }

    /**
     * A downloaded notification sound as a content:// URI the system's sound
     * player may read, for the channel made for it. The read grant goes to
     * the packages that play notification sounds (SystemUI, and the system
     * itself on some versions); granting again on every start keeps it after
     * a reboot, once the app has been opened.
     */
    private fun notificationSoundUri(path: String): String {
        val file = java.io.File(path)
        require(file.isFile) { "No sound at $path" }
        val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.notificationsounds", file)
        for (player in listOf("com.android.systemui", "android")) {
            try {
                grantUriPermission(player, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: Exception) {
                // Not on this phone: the other may still play it.
            }
        }
        return uri.toString()
    }

    /** Whether the launcher entry already is the one [name] asks for. */
    private fun isCurrent(name: String?): Boolean {
        val wanted = aliases[name] ?: ".MainActivity"
        val pm = packageManager
        val all = aliases.values + ".MainActivity"
        return all.all { component -> isEnabled(pm, component) == (component == wanted) }
    }

    private fun isEnabled(pm: PackageManager, suffix: String): Boolean {
        val state = pm.getComponentEnabledSetting(ComponentName(this, "$packageName$suffix"))
        return when (state) {
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
            // The main activity's manifest default is enabled; the aliases' is disabled.
            PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> suffix == ".MainActivity"
            else -> false
        }
    }

    private fun useIcon(name: String?) {
        val wanted = aliases[name] ?: ".MainActivity"
        val pm = packageManager
        val all = aliases.values + ".MainActivity"
        // Enable the wanted one first so there is never a moment with no
        // launcher entry, then retire the others.
        setEnabled(pm, wanted, true)
        for (component in all) if (component != wanted) setEnabled(pm, component, false)
    }

    private fun setEnabled(pm: PackageManager, suffix: String, enabled: Boolean) {
        val component = ComponentName(this, "$packageName$suffix")
        val state = if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        if (pm.getComponentEnabledSetting(component) == state) return
        // The main activity's manifest default is enabled; "default" reads as
        // enabled for it, so asking for enabled again is a no-op there.
        if (suffix == ".MainActivity" && enabled &&
            pm.getComponentEnabledSetting(component) == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT) return
        pm.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
    }
}
