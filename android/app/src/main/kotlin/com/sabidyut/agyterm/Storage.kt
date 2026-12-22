package com.sabidyut.agyterm

import android.content.Context
import android.os.Build
import android.os.Environment
import java.io.File

/** Access to the phone's shared storage (/sdcard), the way Termux exposes it. */
object Storage {
    val root: File get() = Environment.getExternalStorageDirectory() // /storage/emulated/0

    fun hasAccess(@Suppress("UNUSED_PARAMETER") context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()) return true
        // Legacy storage (this app targets API 28): listing works once the permission is granted.
        return root.listFiles() != null
    }

    /** The folder on the phone for what the agents make: seen in the phone's Files app. */
    private const val WORK = "AgntkTrmnl"

    /**
     * That folder as Ubuntu sees it, made if need be; "" without access to the storage. (Only
     * files belong there: the phone's storage has no links and runs no programs, so those stay
     * in Ubuntu's own home.)
     */
    fun workFolder(context: Context): String {
        if (!hasAccess(context)) return ""
        val dir = File(root, WORK)
        return if (dir.isDirectory || dir.mkdirs()) "/sdcard/$WORK" else ""
    }

    /** ~/storage/<name> → path inside Ubuntu (where /sdcard is the phone's storage). */
    val links = linkedMapOf(
        "shared" to "/sdcard",
        "downloads" to "/sdcard/Download",
        "dcim" to "/sdcard/DCIM",
        "pictures" to "/sdcard/Pictures",
        "music" to "/sdcard/Music",
        "movies" to "/sdcard/Movies",
        "documents" to "/sdcard/Documents",
    )
}
