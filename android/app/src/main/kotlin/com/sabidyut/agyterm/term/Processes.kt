package com.sabidyut.agyterm.term

import android.os.Process
import android.system.Os
import java.io.File

/** What runs under the sessions (Android shows an app only its own processes). */
object Processes {
    /**
     * Anything besides the sessions' own shells: a server started with "&", a program in the
     * Android shell. Not sure → true.
     */
    fun anyUnder(sessions: Collection<TermSession>): Boolean = try {
        val parents = HashMap<Int, Int>()
        for (name in File("/proc").list() ?: return true) {
            val pid = name.toIntOrNull() ?: continue
            try {
                if (Os.stat("/proc/$pid").st_uid == Process.myUid()) parents[pid] = parentOf(File("/proc/$pid/stat").readText())
            } catch (_: Exception) { // (ended meanwhile)
            }
        }
        // Ubuntu's sessions are proot and, under it, the shell; the Android shell is itself
        anyBesideShells(parents, sessions.associate { it.pid to if (it.kind == "android") 0 else 1 })
    } catch (_: Exception) {
        true
    }

    /** The parent's pid, from a process's stat line: "12 (a (name) 3) S 1 …". */
    fun parentOf(stat: String): Int = stat.substring(stat.lastIndexOf(')') + 2).split(' ')[1].toInt()

    /**
     * [parents]: each process's parent; [roots]: each session's first process → how many
     * levels under it its shell is.
     */
    fun anyBesideShells(parents: Map<Int, Int>, roots: Map<Int, Int>): Boolean = parents.keys.any { pid ->
        if (parents[pid] == 1) return@any true // (a daemon: it left its shell)
        var at = pid
        var depth = 0
        while (at !in roots) {
            at = parents[at] ?: return@any false // (not of a session: the app itself)
            if (++depth > 64) return@any true
        }
        depth > roots.getValue(at)
    }
}
