package th.cloudup.app.core

import java.io.InputStream

/** A random-access byte source. [open] must start reading at [offset]. */
interface ByteSource {
    val size: Long
    fun open(offset: Long): InputStream
}
