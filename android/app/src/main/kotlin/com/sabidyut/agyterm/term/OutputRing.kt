package com.sabidyut.agyterm.term

/**
 * The last [limit] bytes a program wrote. Starts small and grows as output comes: most tabs
 * never print anywhere near the limit. (Not thread-safe: the session guards it.)
 */
class OutputRing(private val limit: Int, initial: Int = 16 * 1024) {
    private var buf = ByteArray(minOf(initial, limit))
    private var start = 0
    var size = 0
        private set

    fun append(b: ByteArray, n: Int) {
        val from = maxOf(0, n - limit)
        val len = n - from
        if (size + len > buf.size && buf.size < limit) grow(size + len)
        val at = (start + size) % buf.size
        val first = minOf(len, buf.size - at)
        System.arraycopy(b, from, buf, at, first)
        System.arraycopy(b, from + first, buf, 0, len - first)
        val over = size + len - buf.size
        if (over > 0) {
            start = (start + over) % buf.size
            size = buf.size
        } else size += len
    }

    fun toByteArray(): ByteArray {
        val out = ByteArray(size)
        val first = minOf(size, buf.size - start)
        System.arraycopy(buf, start, out, 0, first)
        System.arraycopy(buf, 0, out, first, size - first)
        return out
    }

    /** The memory goes; what comes after starts it anew. */
    fun clear() {
        buf = ByteArray(minOf(1024, limit))
        start = 0
        size = 0
    }

    private fun grow(need: Int) {
        var cap = buf.size
        while (cap < need && cap < limit) cap = minOf(limit, cap * 2)
        val old = toByteArray()
        buf = ByteArray(cap)
        System.arraycopy(old, 0, buf, 0, old.size)
        start = 0
    }
}
